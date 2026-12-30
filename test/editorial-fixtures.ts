import { HOUR, latestEdition } from '../src/news/store.ts';
import type { ReportTelemetry } from '../src/agents/agents.ts';
import type { NewsEvent, SourceLink } from '../src/news/store.ts';
import type { Layout, VerifiedDraft } from '../src/editorial/editorial.ts';
import type { EditorialEngines } from '../src/editorial/workflow.ts';

const names = ['测试信源一', '测试信源二'];
const stories: [title: string, summary: string, publishers: number[]][] = [
  ['开源图像分类工具发布新版并支持批量导入', '新增批量导入和结果导出功能。', [0, 1]],
  ['语音转录程序更新文档', '文档说明支持的音频格式。', [1]]
];

export function fixtureSources() {
  return names.map((name, index) => ({ id: `fixture-${index}`, name, official: index === 0, url: `https://example.com/feed/${index}` }));
}

export function fixtureFeed(index: number, startedAt: number) {
  const { cutoff } = latestEdition(startedAt);
  const records = stories.flatMap(([title, summary, publishers], i) => {
    if (!publishers.includes(index)) return [];
    const publishedAt = new Date(cutoff - (2 + i + index * 0.15) * HOUR).toUTCString();
    const url = `https://example.com/article/${index}/${i}`;
    return [`<item><title>${title}</title><link>${url}</link><description>${summary}</description><pubDate>${publishedAt}</pubDate></item>`];
  });
  return `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>${names[index]}</title>${records.join('')}</channel></rss>`;
}

export const fixtureEngines = {
  async screen(items) {
    return { candidates: items.map(item => ({ eventId: item.id, title: item.title, summary: item.summary,
      reason: `${item.sourceCount} 家测试信源收录。` })) };
  },
  async write(event: NewsEvent, links: SourceLink[] = event.sources, _signal?: AbortSignal, report?: ReportTelemetry) {
    report?.({ model: '测试写稿模型', usage: { input: 1200, output: 400, cached: 240, reasoning: 80, total: 1600 }, complete: true });
    if (event.sourceCount === 1 && links.length === 1) {
      return { readLinks: [], result: { verdict: 'unverified', reason: '模拟原文无法访问，当前只能看到 RSS 摘要。', sources: [] } };
    }
    return { readLinks: links, result: { verdict: 'verified', title: event.title, lead: event.summary,
      sections: [
        { heading: '发生了什么', body: event.summary },
        { heading: '为什么值得关注', body: '正文和来源可在审核页核对。' }
      ],
      sources: links.map(source => ({ ...source, kind: 'report', evidence: '测试用报道。' })) } };
  },
  async layout(_draft?: VerifiedDraft, _signal?: AbortSignal, report?: ReportTelemetry) {
    report?.({ model: '测试排版模型', usage: { input: 600, output: 90, cached: 0, reasoning: 10, total: 690 }, complete: true });
    return { theme: 'mint', category: '产品', highlightSection: 1 };
  },
  async cover(_draft?: VerifiedDraft, _layout?: Layout, _signal?: AbortSignal, report?: ReportTelemetry) {
    report?.({ model: '测试封面模型', usage: { input: 320, output: 130, total: 450 }, complete: true });
    return { layers: [
      { path: 'M150 260 L326 142 L482 235 L310 364 Z', color: 'accent', fill: true, opacity: 0.3, width: 2 },
      { path: 'M150 260 L310 364 L482 235 M310 364 L310 420 M190 180 L326 92 L448 160', color: 'white', fill: false, opacity: 0.6, width: 4 }
    ] };
  }
} satisfies EditorialEngines;
