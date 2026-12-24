const $ = (id) => document.getElementById(id);
const state = { busy: false, report: null, stream: null };
const labels = {
  insufficient_evidence: 'Insufficient evidence', false_alarm: 'False alarm',
  incident: 'Incident', pending: 'Awaiting review', approved: 'Approved',
  rejected: 'Rejected', returned: 'Sent back', unavailable: 'Review unavailable',
};

function el(tag, classes, ...children) {
  const node = document.createElement(tag);
  if (classes) node.className = classes;
  node.append(...children.filter((child) => child != null));
  return node;
}

async function api(path, body) {
  const request = body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : {};
  const response = await fetch(path, { ...request, cache: 'no-store' });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === 'string' ? error.detail : `Request failed (${response.status}).`);
  }
  return response.json();
}

function notice(message, isError = false) {
  $('notice').textContent = message;
  $('notice').classList.toggle('error', isError);
}

function selectButtons() {
  for (const button of document.querySelectorAll('.signal')) {
    button.disabled = state.busy;
    button.setAttribute('aria-current', String(button.dataset.stream === state.stream && (
      !button.dataset.saved || Number(button.dataset.saved) === state.report?.signal.id
    )));
  }
}

async function refreshSignals() {
  try {
    const { signals } = await api('/api/signals');
    const container = $('signals');
    const buttons = new Map([...container.querySelectorAll('button')].map((b) => [b.dataset.stream, b]));
    for (const signal of signals) {
      let button = buttons.get(signal.stream);
      if (!button) {
        button = el('button', 'signal', el('span', 'signal-dot'),
          el('span', 'signal-main', signal.stream), el('span', 'signal-meta'));
        button.dataset.stream = signal.stream;
        button.addEventListener('click', () => openReport(Number(button.dataset.signal), signal.stream, true));
        if (!container.querySelector('button')) container.replaceChildren();
        container.append(button);
      }
      button.dataset.signal = signal.id;
      const freshness = signal.freshness === null ? '—' : `${Math.round(signal.freshness)}s`;
      button.firstChild.className = `signal-dot ${signal.status}`;
      button.lastChild.textContent = freshness;
      button.setAttribute('aria-label', `Investigate ${signal.stream}, ${signal.status}, ${freshness} freshness`);
      buttons.delete(signal.stream);
    }
    for (const button of buttons.values()) button.remove();
    if (!signals.length) container.replaceChildren(el('p', 'muted', 'Waiting for a telemetry cycle.'));
    $('feed-count').textContent = signals.length;
    $('connection').textContent = signals.length ? 'Live demo platform' : 'Waiting for telemetry';
    $('connection-dot').classList.toggle('live', signals.length > 0);
    selectButtons();
  } catch (error) {
    $('connection').textContent = 'Telemetry unavailable';
    $('connection-dot').classList.remove('live');
    $('feed-count').textContent = '';
    $('signals').replaceChildren(el('p', 'muted', error.message));
  }
}

async function refreshHistory() {
  try {
    const { incidents } = await api('/api/incidents');
    $('history').replaceChildren(...incidents.map((item) => {
      const button = el('button', 'signal history-button', el('span', 'signal-main', item.stream),
        el('span', 'signal-meta', `#${item.id}`));
      button.dataset.saved = item.id;
      button.dataset.stream = item.stream;
      button.title = item.title;
      button.addEventListener('click', () => openReport(item.id, item.stream, false));
      return button;
    }));
    if (!incidents.length) $('history').append(el('p', 'muted', 'Investigations will appear here.'));
    selectButtons();
  } catch {
    $('history').replaceChildren(el('p', 'muted', 'Saved investigations are unavailable.'));
  }
}

async function openReport(id, stream, isLive) {
  if (state.busy) return;
  state.busy = true;
  selectButtons();
  notice(isLive ? `Reading scoped evidence for ${stream}…` : 'Opening the saved investigation…');
  try {
    state.report = await (isLive ? api('/api/incidents', { signal_id: id }) : api(`/api/incidents/${id}`));
    state.stream = stream;
    render(state.report);
    notice('Investigation ready.');
    $('report-title').focus({ preventScroll: true });
    if (matchMedia('(max-width: 620px)').matches) $('report-title').scrollIntoView({ block: 'start' });
    await refreshHistory();
  } catch (error) {
    notice(error.message, true);
  } finally {
    state.busy = false;
    selectButtons();
  }
}

function badge(text, tone = '') {
  return el('span', `pill ${tone}`, text);
}

function claims(items) {
  return el('ol', 'steps', ...items.map((item) => {
    const refs = el('span', 'refs', ...item.evidence_ids.map((id) => {
      const link = el('a', '', id);
      link.href = `#${id}`;
      link.addEventListener('click', (event) => {
        const target = $(id);
        if (!target) return;
        event.preventDefault();
        document.querySelector('.evidence.highlight')?.classList.remove('highlight');
        target.classList.add('highlight');
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: 'nearest' });
      });
      return link;
    }));
    return el('li', '', item.statement, refs);
  }));
}

function facts(values, cls = 'facts') {
  return el('dl', cls, ...Object.entries(values).map(([key, value]) =>
    el('div', '', el('dt', '', key[0].toUpperCase() + key.slice(1)), el('dd', '', String(value)))
  ));
}

function section(title, ...children) {
  return el('section', 'panel', el('h3', '', title), ...children);
}

function localTime(timestamp) {
  return new Date(timestamp).toLocaleString();
}

function render(report) {
  const signal = report.signal;
  const title = el('h2', '', report.title);
  title.id = 'report-title';
  title.tabIndex = -1;
  const exports = el('div', 'exports', ...[['JSON', 'json'], ['Readable report', 'md']].map(([label, ext]) => {
    const link = el('a', 'action', label);
    link.href = `/api/incidents/${signal.id}/export/${ext}`;
    return link;
  }));
  const summary = el('section', 'panel summary full',
    el('div', 'title-row',
      badge(labels[report.classification], report.classification === 'incident' ? 'warning' : ''),
      badge(`#${signal.id} · ${signal.stream}`, 'neutral')),
    title, el('p', 'muted', report.confidence_basis),
    facts({ domain: report.domain, severity: report.severity, confidence: report.confidence,
      freshness: signal.freshness == null ? 'Unavailable' : `${signal.freshness}s / ${signal.threshold}s limit` }),
    exports);
  const diagnosis = section('Causal chain',
    report.causal_chain.length ? claims(report.causal_chain) : el('p', 'muted', 'No causal claim supported.'),
    report.alternatives.length ? el('h3', '', 'Alternative explanations') : null,
    report.alternatives.length ? claims(report.alternatives) : null,
    report.gaps.length ? el('h3', '', 'Missing evidence') : null,
    report.gaps.length ? el('ul', 'gaps', ...report.gaps.map((gap) => el('li', '', gap))) : null);
  const ledger = section('Evidence timeline', el('div', 'ledger',
    ...report.evidence.map((record) => {
      const card = el('article', 'evidence',
        el('strong', '', `${record.id} · ${record.component} / ${record.kind}`),
        el('p', 'muted', `${localTime(record.at)} · ${record.locator}`),
        el('pre', '', JSON.stringify(record.data, null, 2)));
      card.id = record.id;
      card.tabIndex = -1;
      return card;
    })
  ));
  const trace = section('Investigation trace',
    el('details', '', el('summary', '', `${report.trace.length} evidence reads`),
      el('ol', 'steps', ...report.trace.map((step) => el('li', '',
        el('strong', '', `${step.tool} · ${step.status}`),
        el('div', '', step.decision),
        el('div', 'muted', `${localTime(step.at)} · ${step.evidence_ids.join(', ') || 'No evidence returned'}`))))),
    el('p', 'muted', `${report.usage.planner} · ${report.usage.duration_ms} ms · ${report.usage.reported_tokens} reported tokens`));
  trace.classList.add('full');
  const review = section('Remediation and approval',
    report.proposal ? facts(report.proposal, 'proposal') : el('p', 'muted', 'A supported root cause is required to propose a change.'),
    report.proposal ? reviewForm(report) : null);
  review.classList.add('full');
  $('report').replaceChildren(el('div', 'report-grid', summary, diagnosis, ledger, review, trace));
}

function reviewForm(report) {
  const stateBadge = badge(labels[report.review.state], 'neutral');
  if (report.review.state !== 'pending') {
    const { reviewer, note, at } = report.review.decision;
    return el('div', 'review', stateBadge, el('p', '', `${reviewer} · ${localTime(at)}`),
      note ? el('p', '', note) : null, el('p', 'muted', 'Execution is outside this workflow.'));
  }
  const reviewer = el('input');
  reviewer.required = true;
  reviewer.maxLength = 80;
  const note = el('textarea');
  note.rows = 2;
  note.maxLength = 1000;
  const buttons = [['Approve', 'approved'], ['Reject', 'rejected'], ['Send back', 'returned']].map(([label, value]) => {
    const button = el('button', value === 'approved' ? 'action primary' : 'action', label);
    button.type = 'submit';
    button.value = value;
    return button;
  });
  const status = el('p', 'error');
  status.setAttribute('role', 'status');
  const form = el('form', 'review', stateBadge,
    el('p', 'muted', 'This records your decision. Execution is outside this workflow.'),
    el('div', 'fields', el('label', '', 'Reviewer', reviewer), el('label', '', 'Decision note', note)),
    el('div', 'exports', ...buttons), status);
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const decision = event.submitter?.value;
    if (!decision || state.busy) return;
    status.textContent = '';
    state.busy = true;
    selectButtons();
    for (const button of buttons) button.disabled = true;
    try {
      state.report = await api(`/api/incidents/${report.signal.id}/decision`, {
        state: decision, reviewer: reviewer.value, note: note.value,
      });
      render(state.report);
      notice('Review decision recorded.');
      $('report-title').focus({ preventScroll: true });
      await refreshHistory();
    } catch (error) {
      status.textContent = error.message;
      for (const button of buttons) button.disabled = false;
    } finally {
      state.busy = false;
      selectButtons();
    }
  });
  return form;
}

refreshSignals();
refreshHistory();
setInterval(refreshSignals, 3000);
