import { PageHeader } from '../components/frame/PageHeader';
import { AIModelsTab } from '../components/AIModelsTab';

export function AIModelsPage() {
  return (
    <div className="flex flex-col h-full">
      <PageHeader page="/settings/ai-models" />
      <div className="flex-1 overflow-y-auto p-6">
        <AIModelsTab />
      </div>
    </div>
  );
}
