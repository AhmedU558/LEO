import { PageHeader } from '../components/frame/PageHeader';
import { ProvidersTab } from '../components/ProvidersTab';

export function ProvidersPage() {
  return (
    <div className="flex flex-col h-full">
      <PageHeader page="/settings/providers" />
      <div className="flex-1 overflow-y-auto p-6">
        <ProvidersTab />
      </div>
    </div>
  );
}
