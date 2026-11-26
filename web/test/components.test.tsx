import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { media } from './setup';
import { Md } from '../src/components/Assistant';
import { Countdown, Field } from '../src/components/ui';
import { JourneyPath, ViabilityRing } from '../src/components/brand';
import { LangSwitch } from '../src/lib/i18n';
import { TaglineReveal } from '../src/components/landing/hospital';
import { InsightsPanel, type Insight } from '../src/components/Insights';

describe('Assistant markdown renderer', () => {
  it('renders bold text and bullet lists', () => {
    const { container } = render(<Md text={'Hello **world**\n- first\n- second\n\nDone'} />);
    expect(container.querySelector('strong')).toHaveTextContent('world');
    expect(container.querySelectorAll('li')).toHaveLength(2);
    expect(container.querySelectorAll('p')).toHaveLength(2);
  });

  it('never injects HTML from model output', () => {
    const payload = '<img src=x onerror="alert(1)"><script>alert(2)</script> **<b>x</b>**';
    const { container } = render(<Md text={payload} />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('script')).toBeNull();
    expect(container.querySelector('b')).toBeNull();
    expect(container.textContent).toContain('<img src=x onerror="alert(1)">');
  });
});

describe('Field', () => {
  it('associates its label with the control', () => {
    render(
      <Field label="Work email">
        <input />
      </Field>,
    );
    expect(screen.getByLabelText('Work email').tagName).toBe('INPUT');
  });

  it('keeps an explicit id', () => {
    render(
      <Field label="Name">
        <input id="custom-id" />
      </Field>,
    );
    expect(screen.getByLabelText('Name')).toHaveAttribute('id', 'custom-id');
  });
});

describe('Countdown', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-06T10:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('shows hours and minutes for long windows', () => {
    const { container } = render(<Countdown to={new Date('2026-11-06T12:30:00Z')} />);
    expect(container.textContent).toBe('2h 30m');
    expect(container.firstChild).not.toHaveClass('urgent');
  });

  it('turns urgent under the threshold and expires', () => {
    const { container } = render(<Countdown to={new Date('2026-11-06T10:05:00Z')} urgentMinutes={10} />);
    expect(container.firstChild).toHaveClass('urgent');
    expect(container.textContent).toBe('5:00');
    act(() => {
      vi.advanceTimersByTime(5 * 60_000 + 1000);
    });
    expect(container.textContent).toBe('expired');
  });

  it('renders a dash without a deadline', () => {
    const { container } = render(<Countdown to={null} />);
    expect(container.textContent).toBe('—');
  });
});

describe('ViabilityRing', () => {
  const tone = (left: number | null, max = 36) => render(<ViabilityRing hoursLeft={left} maxHours={max} />).container.firstElementChild!.className;
  it('colours by remaining fraction', () => {
    expect(tone(30)).toContain('ok');
    expect(tone(12)).toContain('warn');
    expect(tone(4)).toContain('danger');
    expect(tone(null)).toContain('idle');
  });
  it('explains itself in the tooltip', () => {
    const { container } = render(<ViabilityRing hoursLeft={5.5} maxHours={6} />);
    expect(container.firstElementChild).toHaveAttribute('title', '5.5 of 6 hours of viability left');
  });
});

describe('JourneyPath', () => {
  it('announces each step state to screen readers', () => {
    render(
      <JourneyPath
        steps={[
          { label: 'Registered', state: 'done' },
          { label: 'Waiting', state: 'current' },
          { label: 'Paused step', state: 'paused' },
          { label: 'Transplant', state: 'todo' },
        ]}
      />,
    );
    const items = screen.getAllByRole('listitem');
    expect(within(items[0]).getByText('completed')).toHaveClass('sr-only');
    expect(within(items[1]).getByText('in progress')).toBeInTheDocument();
    expect(within(items[2]).getByText('paused')).toBeInTheDocument();
    expect(within(items[3]).getByText('not started')).toBeInTheDocument();
  });
});

describe('language switch', () => {
  const reload = vi.fn();
  const original = window.location;
  beforeEach(() => {
    localStorage.clear();
    reload.mockReset();
    Object.defineProperty(window, 'location', { configurable: true, value: { ...original, reload } });
  });
  afterEach(() => {
    Object.defineProperty(window, 'location', { configurable: true, value: original });
  });

  it('offers English and Tamil only, remembers the choice and reloads into it', async () => {
    render(<LangSwitch />);
    const buttons = screen.getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['EN', 'தமிழ்']);
    expect(screen.getByRole('button', { name: 'EN' })).toHaveAttribute('aria-pressed', 'true');
    await userEvent.click(screen.getByRole('button', { name: 'தமிழ்' }));
    expect(localStorage.getItem('po.lang')).toBe('ta');
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('choosing the language already shown does nothing', async () => {
    render(<LangSwitch />);
    await userEvent.click(screen.getByRole('button', { name: 'EN' }));
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('TaglineReveal', () => {
  afterEach(() => {
    media.reduce = false;
  });
  it('shows every word fully lit when the user prefers reduced motion', () => {
    media.reduce = true;
    const { container } = render(<TaglineReveal lines={['Every organ has a clock.', 'We protect both.']} />);
    const words = container.querySelectorAll('[data-w]');
    expect(words).toHaveLength(8);
    words.forEach((w) => expect(w).toHaveClass('on'));
    expect(screen.getByRole('heading')).toHaveAccessibleName('Every organ has a clock. We protect both.');
  });
});

describe('InsightsPanel', () => {
  it('groups insights into benefits, risks and considerations and labels AI items', () => {
    const insights: Insight[] = [
      { kind: 'pro', title: 'No HLA-DR mismatch', detail: 'x', basis: 'rule' },
      { kind: 'con', title: 'Long cold ischaemia', detail: 'y', basis: 'rule' },
      { kind: 'consider', title: 'AI flags: Donor age', detail: 'z', basis: 'ai' },
    ];
    const { container } = render(<InsightsPanel insights={insights} />);
    const cols = container.querySelectorAll('.insight-col');
    expect(cols).toHaveLength(3);
    expect(cols[0]).toHaveTextContent('No HLA-DR mismatch');
    expect(cols[1]).toHaveTextContent('Long cold ischaemia');
    expect(cols[2]).toHaveTextContent('AI flags: Donor age');
    expect(within(cols[2] as HTMLElement).getByText('AI')).toBeInTheDocument();
  });

  it('renders nothing without insights', () => {
    const { container } = render(<InsightsPanel insights={undefined} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('DemoAccounts', () => {
  it('renders nothing when demo sign in is disabled on the server', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify({ enabled: false, staff: [], citizens: [] }), { headers: { 'content-type': 'application/json' } }));
    const { DemoAccounts } = await import('../src/components/DemoAccounts');
    const { AuthProvider } = await import('../src/lib/auth');
    const { container } = render(
      <MemoryRouter>
        <AuthProvider>
          <DemoAccounts kind="staff" />
        </AuthProvider>
      </MemoryRouter>,
    );
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(container.querySelector('.demo-panel')).toBeNull();
  });

  it('lists citizens when enabled', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) =>
      new Response(
        JSON.stringify(String(url).includes('demo-accounts') ? { enabled: true, staff: [], citizens: [{ phone: '9876500001', label: 'Transplant patient', description: 'desc' }] } : { user: null }),
        { headers: { 'content-type': 'application/json' } },
      ),
    );
    const { DemoAccounts } = await import('../src/components/DemoAccounts');
    const { AuthProvider } = await import('../src/lib/auth');
    render(
      <MemoryRouter>
        <AuthProvider>
          <DemoAccounts kind="citizen" />
        </AuthProvider>
      </MemoryRouter>,
    );
    expect(await screen.findByText('Transplant patient')).toBeInTheDocument();
  });
});
