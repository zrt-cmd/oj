import { useState, type ChangeEvent } from "react";
import {
  downloadImportTemplate, importProblemsFile, importProblemsText,
  type ImportFormat, type ImportItemResult, type ImportResult, type User,
} from "./spacesApi";

const ACTION_META: Record<ImportItemResult["action"], { label: string; tone: "ok" | "info" | "warn" | "bad" }> = {
  create: { label: "新建", tone: "ok" },
  update: { label: "覆盖更新", tone: "info" },
  duplicate: { label: "重复跳过", tone: "warn" },
  error: { label: "格式错误", tone: "bad" },
};

const QUICK_EXAMPLE = JSON.stringify({
  problems: [{
    slug: "p-sample-sum",
    title: "两数之和示例",
    difficulty: "easy",
    tags: ["输入输出", "数学"],
    statement: "读取两个整数 a 和 b，输出它们的和。",
    input_description: "一行两个整数 a、b。",
    output_description: "一行一个整数 a + b。",
    constraints: "-10^9 ≤ a, b ≤ 10^9",
    judge_mode: "exact",
    time_limit_ms: 1000,
    memory_limit_mb: 128,
    public_cases: [["1 2\n", "3\n"]],
    private_cases: [["10 20\n", "30\n"]],
  }],
}, null, 2);

export default function ProblemImportModal({ user, onClose, onImported }: {
  user: User;
  onClose: () => void;
  onImported: (summary: string) => void;
}) {
  const isSuper = Boolean(user.is_superuser);
  const [sourceMode, setSourceMode] = useState<"file" | "text">("file");
  const [file, setFile] = useState<File | null>(null);
  const [textFormat, setTextFormat] = useState<ImportFormat>("json");
  const [textContent, setTextContent] = useState("");
  const [updateExisting, setUpdateExisting] = useState(false);
  const [autoPublish, setAutoPublish] = useState(false);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<ImportResult | null>(null);

  function resetPreview() {
    setPreview(null);
    setError("");
  }

  function onFileChange(e: ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0] ?? null;
    resetPreview();
    if (!picked) { setFile(null); return; }
    if (picked.size > 5 * 1024 * 1024) {
      setError("文件超过 5 MB 上限，请拆分后分批导入。");
      setFile(null);
      return;
    }
    setFile(picked);
  }

  async function runCheck(dryRun: boolean) {
    if (busy) return;
    if (sourceMode === "file" && !file) {
      setError("请先选择一个 .json、.jsonl、.csv 或 .xlsx 文件。");
      return;
    }
    if (sourceMode === "text" && !textContent.trim()) {
      setError("请先粘贴题目内容，或点击「填入示例」测试格式。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = sourceMode === "file"
        ? await importProblemsFile({ file: file!, dry_run: dryRun, update: updateExisting, publish: autoPublish })
        : await importProblemsText({ format: textFormat, content: textContent, dry_run: dryRun, update: updateExisting, publish: autoPublish });
      if (dryRun) {
        setPreview(res);
      } else {
        const msg = `导入完成：新建 ${res.created} 道，更新 ${res.updated} 道，已发布 ${res.published} 道`
          + (res.duplicate_count ? `，跳过重复 ${res.duplicate_count} 道` : "")
          + (res.error_count ? `，跳过错误 ${res.error_count} 道` : "") + "。";
        onImported(msg);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "导入校验失败，请检查文件格式。");
    } finally {
      setBusy(false);
    }
  }

  async function grabTemplate(fmt: ImportFormat) {
    setError("");
    try {
      await downloadImportTemplate(fmt);
    } catch (err) {
      setError(err instanceof Error ? err.message : "下载模板失败。");
    }
  }

  return (
    <div className="mt-mask" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="mt-modal cs-modal cs-modal--xl" role="dialog" aria-modal="true" aria-label="批量导入题目" style={{ position: "relative" }}>
        <button className="mt-close" aria-label="关闭" onClick={onClose}>×</button>
        <h2>批量导入题目</h2>

        <div className="cs-import-guide">
          <div className="cs-import-guide-head">
            <strong>导入规范与防错说明（先预检、再入库，单次上限 300 题 / 5 MB）</strong>
            <div className="cs-import-tpls">
              <span>下载标准模板：</span>
              <button type="button" className="mt-linklike" onClick={() => void grabTemplate("json")}>JSON 模板</button>
              <button type="button" className="mt-linklike" onClick={() => void grabTemplate("csv")}>CSV 模板（Excel 可直接编辑）</button>
              <button type="button" className="mt-linklike" onClick={() => void grabTemplate("jsonl")}>JSONL 模板</button>
            </div>
          </div>
          <ul className="cs-import-rules">
            <li><b>必填字段：</b><code>slug</code>（仅字母/数字/连字符/下划线，全库唯一）、<code>title</code>、<code>statement</code>。</li>
            <li><b>常用可选：</b><code>difficulty</code>（支持 <code>easy/medium/hard</code> 或 <code>基础/中等/提高</code>）、<code>tags</code>、<code>judge_mode</code>（<code>exact/float/spj/functional</code>）、<code>time_limit_ms</code>（100–10000）、<code>memory_limit_mb</code>（16–1024）。</li>
            <li><b>测试点格式：</b><code>public_cases</code> 与 <code>private_cases</code> 为二维数组 <code>[["输入\n","期望输出\n"]]</code>（CSV 中填入 JSON 字符串），单题最多 50 组、单组 ≤ 64 KB。</li>
            <li><b>发布与权限：</b>勾选“自动发布”时，仅含 <b>≥ 1 组私有测试</b> 的题会直接发布，其余自动存为草稿；{isSuper ? "超管勾选“覆盖已有”可更新全校同 slug 题。" : "教师勾选“覆盖已有”仅允许更新本人创建的题。"}</li>
          </ul>
        </div>

        <div className="cs-import-tabs" role="tablist" aria-label="导入方式">
          <button
            type="button" role="tab" aria-selected={sourceMode === "file"}
            className={sourceMode === "file" ? "is-active" : ""}
            onClick={() => { setSourceMode("file"); resetPreview(); }}
          >上传文件（推荐）</button>
          <button
            type="button" role="tab" aria-selected={sourceMode === "text"}
            className={sourceMode === "text" ? "is-active" : ""}
            onClick={() => { setSourceMode("text"); resetPreview(); }}
          >直接粘贴文本</button>
        </div>

        {sourceMode === "file" ? (
          <div className="cs-import-drop">
            <label htmlFor="imp-file" className="cs-import-file-label">
              <span>{file ? `已选择：${file.name}（${(file.size / 1024).toFixed(1)} KB）` : "点击选择题目文件（.json / .jsonl / .csv，UTF-8 编码）"}</span>
              <input id="imp-file" type="file" accept=".json,.jsonl,.csv,.xlsx" onChange={onFileChange} />
            </label>
            <p className="cs-muted-text" style={{ margin: "6px 0 0" }}>
              Excel 编辑后请另存为「CSV UTF-8（逗号分隔）」或直接使用 JSON 模板，避免中文乱码。
            </p>
          </div>
        ) : (
          <div className="cs-field">
            <div className="cs-import-paste-bar">
              <label htmlFor="imp-fmt">文本格式</label>
              <select
                id="imp-fmt" className="cs-input cs-mgr-select"
                value={textFormat}
                onChange={e => { setTextFormat(e.target.value as ImportFormat); resetPreview(); }}
              >
                <option value="json">JSON</option>
                <option value="jsonl">JSONL（每行一题）</option>
                <option value="csv">CSV（含表头）</option>
              </select>
              <button
                type="button" className="mt-linklike"
                onClick={() => { setTextFormat("json"); setTextContent(QUICK_EXAMPLE); resetPreview(); }}
              >填入 JSON 示例</button>
            </div>
            <textarea
              className="cs-input cs-mono-area"
              rows={7}
              value={textContent}
              onChange={e => { setTextContent(e.target.value); resetPreview(); }}
              placeholder="在此粘贴 JSON、JSONL 或 CSV 内容…"
            />
          </div>
        )}

        <div className="cs-import-opts">
          <label className="cs-check">
            <input type="checkbox" checked={updateExisting} onChange={e => { setUpdateExisting(e.target.checked); setPreview(null); }} />
            <span>覆盖已存在的同 slug 题目（默认跳过重复）</span>
          </label>
          <label className="cs-check">
            <input type="checkbox" checked={autoPublish} onChange={e => { setAutoPublish(e.target.checked); setPreview(null); }} />
            <span>含私有测试点的题目导入后直接发布</span>
          </label>
        </div>

        <div className="cs-form-foot">
          <button type="button" className="mt-btn mt-btn-pill" disabled={busy} onClick={() => void runCheck(true)}>
            {busy ? "校验中…" : "第 1 步：预检校验"}
          </button>
          <button
            type="button"
            className="mt-btn mt-btn-solid"
            disabled={busy || !preview || preview.valid_count === 0}
            onClick={() => void runCheck(false)}
          >
            {preview ? `第 2 步：确认导入（${preview.valid_count} 道）` : "请先执行预检"}
          </button>
        </div>

        {error && <p className="cs-msg cs-msg--error" role="alert">{error}</p>}

        {preview && (
          <div className="cs-import-preview">
            <div className="cs-import-summary">
              <span>总计 <b className="num">{preview.total}</b></span>
              <span className="cs-sum-ok">可导入 <b className="num">{preview.valid_count}</b></span>
              <span className="cs-sum-warn">重复跳过 <b className="num">{preview.duplicate_count}</b></span>
              <span className="cs-sum-bad">格式错误 <b className="num">{preview.error_count}</b></span>
            </div>
            <div className="cs-scroll cs-tc-list">
              <table className="cs-full">
                <thead>
                  <tr><th>#</th><th>Slug</th><th>标题</th><th>样例/私测</th><th>预检结论</th><th>说明</th></tr>
                </thead>
                <tbody>
                  {preview.items.map(item => {
                    const meta = ACTION_META[item.action];
                    return (
                      <tr key={`${item.index}-${item.slug}`}>
                        <td className="num">{item.index}</td>
                        <td><code>{item.slug || "—"}</code></td>
                        <td>{item.title || "—"}</td>
                        <td className="num">
                          {item.public_count != null ? `${item.public_count} / ${item.private_count}` : "—"}
                        </td>
                        <td>
                          <span className="cs-status">
                            <span className={`cs-dot cs-dot--${meta.tone}`} aria-hidden="true" />
                            {meta.label}
                          </span>
                        </td>
                        <td className="cs-import-reason">
                          {item.reason || (item.will_publish ? "导入后自动发布" : item.action === "create" || item.action === "update" ? "存为草稿" : "—")}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
