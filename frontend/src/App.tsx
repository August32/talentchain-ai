import { Badge, Card } from '@/components/ui';

export function App() {
  return (
    <main className="min-h-screen bg-canvas p-8 text-primary">
      <Card className="mx-auto max-w-2xl">
        <div className="flex items-center justify-between">
          <h1 className="text-lg font-semibold tracking-tight">
            2026AI数字化人才平台 · TalentChain AI
          </h1>
          <Badge tone="accent">Design System Hardened</Badge>
        </div>
        <p className="mt-2 text-sm text-secondary">
          雅致暖灰深蓝风（Warm Linen &amp; Slate Navy Precision）设计令牌与机器校验已就绪。
        </p>
      </Card>
    </main>
  );
}
