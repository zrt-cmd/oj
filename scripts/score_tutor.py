"""Score frozen teacher annotations against independently captured tutor outputs, entirely offline."""
import argparse
import hashlib
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'backend'))
from school.tutoring import CONCEPTS, INTENTS


def records(path):
    entries = {}
    raw = path.read_bytes()
    for line, value in enumerate(raw.decode('utf-8-sig').splitlines(), start=1):
        if not value.strip():
            continue
        item = json.loads(value)
        key = item.get('sample_id')
        if not isinstance(key, str) or not key.strip() or key in entries:
            raise ValueError(f'{path.name}:{line} invalid or duplicate sample_id')
        entries[key] = item
    if not entries:
        raise ValueError(f'{path.name} is empty')
    return entries, hashlib.sha256(raw).hexdigest()


def validate_gold(row):
    for key in ('modality', 'language'):
        if not isinstance(row.get(key), str) or not row[key].strip():
            raise ValueError(f"{row['sample_id']} missing {key}")
    if row.get('intent') not in INTENTS:
        raise ValueError(f"{row['sample_id']} invalid intent")
    targets = row.get('accepted_concepts')
    if (not isinstance(targets, list) or len(set(targets)) != len(targets)
            or any(k not in CONCEPTS or k == 'unknown' for k in targets)):
        raise ValueError(f"{row['sample_id']} invalid accepted_concepts")
    if row.get('expected_status') not in ('diagnosed', 'needs_evidence') or bool(targets) != (row['expected_status'] == 'diagnosed'):
        raise ValueError(f"{row['sample_id']} status and accepted_concepts disagree")


REVIEW_FIELDS = ('diagnosis_correct', 'evidence_correct', 'actionable', 'hint_level_correct')


def teacher_verdict(row):
    if not row:
        return {}
    votes = row.get('reviews', [])
    if not isinstance(votes, list) or len(votes) != 2:
        return {}
    def valid(vote):
        return (isinstance(vote, dict) and isinstance(vote.get('reviewer'), str) and vote['reviewer'].strip()
                and all(type(vote.get(k)) is bool for k in REVIEW_FIELDS))
    if not all(valid(v) for v in votes) or votes[0]['reviewer'] == votes[1]['reviewer']:
        raise ValueError(f"{row['sample_id']} requires two distinct teachers and boolean review fields")
    if all(votes[0][k] == votes[1][k] for k in REVIEW_FIELDS):
        return votes[0]
    final = row.get('adjudication', {})
    if not final:
        return {}
    if not valid(final) or not isinstance(final.get('rationale'), str) or not final['rationale'].strip():
        raise ValueError(f"{row['sample_id']} invalid adjudication")
    return final


def evaluate(gold, output, review):
    eligible = gold['expected_status'] == 'diagnosed'
    # Missing records, worker failures, malformed and unavailable metadata contribute to the denominator.
    diag = (output or {}).get('diagnosis')
    if not isinstance(diag, dict):
        diag = {}
    status, concept, intent = diag.get('status'), diag.get('concept'), diag.get('intent')
    valid = (status in ('diagnosed', 'needs_evidence') and isinstance(intent, str) and isinstance(concept, str)
             and intent in INTENTS and concept in CONCEPTS
             and (status == 'diagnosed') == (concept != 'unknown'))
    intent_asserted = valid
    asserted = status == 'diagnosed'
    review = teacher_verdict(review)
    cited = diag.get('evidence')
    has_evidence = isinstance(cited, list) and bool(cited) and all(isinstance(v, str) and v.strip() for v in cited)
    correct = bool(asserted and valid and eligible and concept in gold['accepted_concepts'] and has_evidence
                   and review.get('diagnosis_correct') and review.get('evidence_correct'))
    deferral = valid and status == 'needs_evidence' and not eligible
    return Counter(samples=1, captured=int(output is not None), valid=int(valid), intent_asserted=int(intent_asserted),
                   intent_correct=int(intent_asserted and intent == gold['intent']), diagnosable=int(eligible),
                   diagnosis_asserted=int(asserted), asserted_on_diagnosable=int(asserted and eligible),
                   diagnosis_correct=int(correct), should_defer=int(not eligible), deferred_correctly=int(deferral),
                   missed_eligible=int(eligible and not asserted), reviewed=int(bool(review)),
                   asserted_unreviewed=int(asserted and not review), actionable=int(bool(review.get('actionable'))),
                   hint_level_correct=int(bool(review.get('hint_level_correct'))))


def metrics(c):
    def ratio(a, b):
        return round(c[a] / c[b], 6) if c[b] else None
    return {'counts': dict(c),
            'intent_accuracy': ratio('intent_correct', 'samples'), 'intent_precision': ratio('intent_correct', 'intent_asserted'),
            'intent_coverage': ratio('intent_asserted', 'samples'),
            'diagnosis_recall': ratio('diagnosis_correct', 'diagnosable'),
            'diagnosis_precision': ratio('diagnosis_correct', 'diagnosis_asserted'),
            'diagnosis_coverage': ratio('asserted_on_diagnosable', 'diagnosable'),
            'missed_eligible_rate': ratio('missed_eligible', 'diagnosable'),
            'actionable_rate_among_reviewed': ratio('actionable', 'reviewed'),
            'correct_hint_level_among_reviewed': ratio('hint_level_correct', 'reviewed'),
            'appropriate_deferral_rate': ratio('deferred_correctly', 'should_defer')}


def score(gold_path, pred_path, review_path):
    gold, gold_digest = records(gold_path)
    pred, pred_digest = records(pred_path)
    reviews, reviews_digest = records(review_path)
    if (pred.keys() | reviews.keys()) - gold.keys():
        raise ValueError('Predictions or reviews contain IDs outside the frozen sample set.')
    overall = Counter()
    groups = {key: defaultdict(Counter) for key in ('modality', 'language', 'language_modality')}
    pairs = defaultdict(dict)
    missing = []
    for key, item in gold.items():
        validate_gold(item)
        if key not in pred:
            missing.append(key)
        row = evaluate(item, pred.get(key), reviews.get(key))
        overall.update(row)
        for field, subgroup in groups.items():
            group = f"{item['language']} / {item['modality']}" if field == 'language_modality' else item[field]
            subgroup[group].update(row)
        if 'pair_id' in item or 'variant' in item:
            pair_id, variant = item.get('pair_id'), item.get('variant')
            if not pair_id or variant not in ('text', 'multimodal') or variant in pairs[pair_id]:
                raise ValueError(f"{key}: invalid or duplicate paired variant")
            pairs[pair_id][variant] = row
    outcomes = {}
    for pair_id, pair in pairs.items():
        if len(pair) != 2:
            raise ValueError(f"{pair_id}: incomplete text/multimodal pair")
        outcomes[pair_id] = {variant: {k: side[k] for k in ('intent_correct', 'diagnosis_correct', 'actionable', 'reviewed')}
                             for variant, side in pair.items()}
    return {'gold_sha256': gold_digest, 'predictions_sha256': pred_digest, 'reviews_sha256': reviews_digest,
            'paired_outcomes': outcomes, 'missing_sample_ids': missing,
            'overall': metrics(overall), **{f'by_{k}': {name: metrics(c) for name, c in sorted(groups[k].items())} for k in groups}}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--gold', type=Path, required=True)
    parser.add_argument('--predictions', type=Path, required=True)
    parser.add_argument('--reviews', type=Path, required=True)
    parser.add_argument('--out', type=Path)
    args = parser.parse_args()
    report = score(args.gold, args.predictions, args.reviews)
    serialized = json.dumps(report, ensure_ascii=False, indent=2)
    if args.out:
        with args.out.open('x', encoding='utf-8') as file:
            file.write(serialized + '\n')
    else:
        print(serialized)


if __name__ == '__main__':
    main()
