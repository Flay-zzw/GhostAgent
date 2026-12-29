import { HOUR, latestEdition } from './store.ts';
import type { ReportTelemetry } from './agents.ts';
import type { NewsEvent, SourceLink } from './store.ts';
import type { Layout, VerifiedDraft } from './editorial.ts';
import type { EditorialEngines } from './workflow.ts';

const names = ['北辰研究', '模型观察', '开源周刊', '技术日报'];
const stories: [title: string, summary: string, publishers: number[]][] = [
  ['北辰实验室发布开放权重多模态模型 Aurora 2', '新版本支持直接读取图像和文档，并开放模型权重与本地推理示例。', [0, 1, 2, 3]],
  ['开源工具 PaperLens 新增论文图表解析功能', '新版可把图表与正文引用一起导出，便于做文献笔记和交叉对照。', [1, 2, 3]],
  ['轻量代码模型 SwiftCode 公开社区评测结果', '评测涵盖代码补全、错误修复和单元测试生成，研究团队同步开放了数据与复现实验。', [0, 1, 3]],
  ['VectorKit 发布向量检索性能基准', '基准包含多语种文本和混合检索场景，可对比几个常用索引方案。', [0, 2]],
  ['浏览器助手 Lantern 支持本地运行', '新版本把常见的网页摘要任务放到设备端执行。', [2, 3]],
  ['语音项目 Echo Studio 发布低延迟演示', '示例包含实时字幕和多说话人场景。', [1]],
  ['开放数据集 CityScenes 增加夜间样本', '新增多城市街景，附带场景标注与数据说明。', [0]]
];

export function demoSources(origin: string) {
  return names.map((name, index) => ({ id: `demo-${index}`, name, official: index === 0, url: `${origin}/demo-feed/${index}` }));
}

export function demoFeed(index: number, startedAt: number) {
  const { cutoff } = latestEdition(startedAt);
  const records = stories.flatMap(([title, summary, publishers], i) => {
    if (!publishers.includes(index)) return [];
    const publishedAt = new Date(cutoff - (2 + i + index * 0.15) * HOUR).toUTCString();
    const url = `https://example.com/demo/${index}/${i}`;
    return [`<item><title>${title}</title><link>${url}</link><description>${summary}</description><pubDate>${publishedAt}</pubDate></item>`];
  });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${names[index]}</title>${records.join('')}</channel></rss>`;
}

export const demoEngines = {
  async screen(items) {
    return { candidates: items.map(item => ({ eventId: item.id, title: item.title, summary: item.summary,
      reason: `${item.sourceCount} 家演示信源收录，可作为本期选题。` })) };
  },
  async write(event: NewsEvent, links: SourceLink[] = event.sources, _signal?: AbortSignal, report?: ReportTelemetry) {
    report?.({ model: '演示写稿模型', usage: { input: 1200, output: 400, cached: 240, reasoning: 80, total: 1600 }, complete: true });
    if (event.sourceCount === 1 && links.length === 1) {
      return { readLinks: [], result: { verdict: 'unverified', reason: '模拟原文无法访问，当前只能看到 RSS 摘要。', sources: [] } };
    }
    return { readLinks: links, result: { verdict: 'verified', title: event.title, lead: event.summary,
      sections: [
        { heading: '发生了什么', body: `${event.summary}\n\n这篇稿件来自 GhostAgent 的本地演示。` },
        { heading: '为什么值得关注', body: '这个虚构案例用于演示如何在审核页查看正文、信息卡和来源。' }
      ],
      sources: links.map(source => ({ ...source, kind: 'report', evidence: '本地模拟信源，示例内容为虚构。' })) } };
  },
  async layout(_draft?: VerifiedDraft, _signal?: AbortSignal, report?: ReportTelemetry) {
    report?.({ model: '演示排版模型', usage: { input: 600, output: 90, cached: 0, reasoning: 10, total: 690 }, complete: true });
    return { theme: 'mint', category: '产品', highlightSection: 1 };
  },
  async cover(_draft?: VerifiedDraft, _layout?: Layout, _signal?: AbortSignal, report?: ReportTelemetry) {
    report?.({ model: '演示封面模型', usage: { input: 320, output: 130, total: 450 }, complete: true });
    return { layers: [
      { path: 'M150 260 L326 142 L482 235 L310 364 Z', color: 'accent', fill: true, opacity: 0.3, width: 2 },
      { path: 'M150 260 L310 364 L482 235 M310 364 L310 420 M190 180 L326 92 L448 160', color: 'white', fill: false, opacity: 0.6, width: 4 }
    ] };
  }
} satisfies EditorialEngines;
