"""Run with python -m unittest discover -s scripts -p test_tutor_scoring.py."""
from copy import deepcopy
from pathlib import Path
import unittest

from score_tutor import evaluate, metrics, score, teacher_verdict

EXAMPLES = Path(__file__).resolve().parents[1] / 'docs' / 'templates'


class TutorScoringTests(unittest.TestCase):
    def setUp(self):
        self.gold = {'intent': 'debug', 'expected_status': 'diagnosed', 'accepted_concepts': ['boundary']}
        self.out = {'diagnosis': {'status': 'diagnosed', 'concept': 'boundary', 'intent': 'debug', 'evidence': ['选区']}}
        self.vote = {'diagnosis_correct': True, 'evidence_correct': True, 'actionable': True, 'hint_level_correct': True}
        self.review = {'sample_id': 'a', 'reviews': [{**self.vote, 'reviewer': x} for x in ['A', 'B']]}

    def test_unreviewed_wrong_evidence_and_disputed_claims_count_in_precision_denominator(self):
        cases = [None, {}, {'reviews': []}, {**self.review, 'reviews': [{**v, 'evidence_correct': False}
                  for v in self.review['reviews']]}]
        dispute = deepcopy(self.review)
        dispute['reviews'][0]['actionable'] = False
        cases.append(dispute)
        for case in cases:
            c = evaluate(self.gold, self.out, case)
            self.assertEqual(c['diagnosis_asserted'], 1)
            self.assertEqual(c['diagnosis_correct'], 0)
        dispute['adjudication'] = {**self.vote, 'reviewer': 'C', 'rationale': '可据给出的下标检查。'}
        self.assertEqual(evaluate(self.gold, self.out, dispute)['diagnosis_correct'], 1)

    def test_no_citation_malformed_and_missing(self):
        self.out['diagnosis']['evidence'] = []
        self.assertEqual(evaluate(self.gold, self.out, self.review)['diagnosis_correct'], 0)
        self.out['diagnosis']['concept'] = 'invalid'
        self.assertEqual(evaluate(self.gold, self.out, self.review)['diagnosis_asserted'], 1)
        c = evaluate(self.gold, None, None)
        self.assertEqual(c['missed_eligible'], 1)
        self.assertIsNone(metrics(c)['diagnosis_precision'])
        duplicate = deepcopy(self.review)
        duplicate['reviews'][1]['reviewer'] = 'A'
        with self.assertRaises(ValueError):
            teacher_verdict(duplicate)

    def test_examples_paired_and_grouped(self):
        report = score(*(EXAMPLES / f'tutor_{file}.example.jsonl' for file in ('gold', 'predictions', 'reviews')))
        scores = report['overall']
        self.assertEqual(scores['counts']['samples'], 4)
        self.assertEqual(scores['diagnosis_precision'], 0.5)
        self.assertEqual(scores['diagnosis_coverage'], 0.5)
        self.assertEqual(scores['intent_accuracy'], 1.0)
        self.assertEqual(len(report['by_language_modality']), 4)
        self.assertEqual(report['paired_outcomes']['PY-BOUND']['multimodal']['diagnosis_correct'], 1)
