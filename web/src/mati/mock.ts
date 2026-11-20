// 公开预览层 mock：形状镜像 docs/API.md 的公开字段子集。
// 红线：只含公开题面元数据与公开样例计数，绝不含私有测试/参考解。
export interface PublicProblem {
  id: number;
  /** 展示编号（P01…）。契约增量：待写入 docs/API.md 的 display_code 字段，见 design/DESIGN.md */
  display_code: string;
  title: string;
  difficulty: "easy" | "medium" | "hard";
  tags: string[];
  sample_count: number;
}

export const DIFF_LABEL: Record<PublicProblem["difficulty"], string> = {
  easy: "基础",
  medium: "中等",
  hard: "提高",
};

export const PUBLIC_PROBLEMS: PublicProblem[] = [
  { id: 1, display_code: "P01", title: "A+B：读取并输出", difficulty: "easy", tags: ["输入输出"], sample_count: 2 },
  { id: 2, display_code: "P02", title: "三个数中的最大值", difficulty: "easy", tags: ["条件"], sample_count: 2 },
  { id: 3, display_code: "P05", title: "回文判断", difficulty: "medium", tags: ["字符串"], sample_count: 2 },
  { id: 4, display_code: "P06", title: "质数计数", difficulty: "medium", tags: ["数论"], sample_count: 2 },
  { id: 5, display_code: "P09", title: "最大公约数", difficulty: "medium", tags: ["数论"], sample_count: 2 },
];
