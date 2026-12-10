export const sections = [
  { key: 'MEDIA', title: '设备与流媒体' },
  { key: 'RECORDING', title: '录像回放' },
  { key: 'TIANYAN', title: '天眼' },
  { key: 'IMAGE_COLLECTION', title: '图像采集' },
] as const;

export type Category = (typeof sections)[number]['key'];

export interface Example {
  category: Category;
  exampleValue: string;
  id: string;
  note: string;
  title: string;
  type: string;
}

export interface SampleWorkspace {
  items: Example[];
  schemaVersion: 1;
  source: 'STARTUP_SAMPLE';
}

export function groupSamples(workspace: SampleWorkspace) {
  if (workspace.schemaVersion !== 1 || workspace.source !== 'STARTUP_SAMPLE') {
    throw new Error('Invalid startup sample workspace');
  }
  return sections.map((section) => ({
    ...section,
    items: workspace.items.filter((item) => item.category === section.key),
  }));
}
