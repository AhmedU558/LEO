import { useNavigate, useSearchParams } from 'react-router';
import { BookOpen, Download, Globe, Plus, Search, Terminal, Wrench } from '../../components/icons';
import { PageHomeTab } from '../../components/PageHomeTab';

const IDEAS = [
  'Write emails the way you do',
  'Read spreadsheets and find trends',
  'Search the web and name the sources',
  'Turn meeting notes into tasks',
  'Watch a server and read its logs',
  'Translate documents',
];

/** The Skills page's "How it works". */
export function HomeTab() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const goToTab = (tab: string) => {
    const params = new URLSearchParams(searchParams);
    params.set('tab', tab);
    navigate({ search: params.toString() }, { replace: true });
  };

  return (
    <PageHomeTab
      title="Teach LEO a kind of work"
      subtitle="A skill is a set of written instructions. Once installed, LEO follows it whenever the work fits."
      cta={{ label: 'Find skills', icon: Search, onClick: () => goToTab('discover') }}
      quickActions={[
        {
          icon: Terminal,
          label: 'Installed skills',
          description: 'Turn your skills on or off, or remove them',
          onClick: () => goToTab('installed'),
        },
        {
          icon: Plus,
          label: 'Create a skill',
          description: 'Write your own, step by step',
          onClick: () => goToTab('create'),
        },
      ]}
      features={[
        {
          icon: BookOpen,
          title: 'Plain text',
          description:
            'Skills use the open SKILL.md format, so you can read and change every word.',
        },
        {
          icon: Download,
          title: 'Ready at once',
          description: 'LEO can use a skill as soon as it is installed, without a restart.',
        },
        {
          icon: Globe,
          title: 'Shared by others',
          description: 'Search npm for skills other people have published.',
        },
        {
          icon: Wrench,
          title: 'Can bring tools',
          description: 'A skill may add its own tools and connections.',
        },
      ]}
      steps={[
        {
          title: 'Find or write a skill',
          detail: 'Search under Discover, or write your own under Create.',
        },
        {
          title: 'Install it',
          detail: 'Click Install, drop in a .skill file, or paste the address of a SKILL.md file.',
        },
        { title: 'Ask LEO', detail: 'Ask for that kind of work and LEO uses the skill.' },
        {
          title: 'Improve it',
          detail: 'Test how well the skill works and let LEO suggest a better version.',
        },
      ]}
    >
      <section>
        <h3 className="mb-2 font-semibold text-text-primary">Ideas</h3>
        <ul className="list-disc space-y-1 pl-5 text-sm text-text-secondary">
          {IDEAS.map((idea) => (
            <li key={idea}>{idea}</li>
          ))}
        </ul>
      </section>
    </PageHomeTab>
  );
}
