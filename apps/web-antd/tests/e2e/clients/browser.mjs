import {
  loadReplayClip,
  resolveHitReplay,
} from '#/views/vision/plugin-events/hit-replay';

// Executed only in the isolated browser. No network mocking takes place here.
function argumentsFor(row, signal) {
  const { fn, path, input: x } = row;
  const { body, query, fields } = x;
  const last = path.split('/').at(-1);
  const names = { ...query, ...body, ...fields };
  const action =
    { 'device-info': 'info', catalog: 'catalog' }[path.split('/').at(-2)] ??
    last;
  let params = row.method === 'GET' ? query : body;
  if (path.includes('/pageListByEntity/'))
    params = { ...query, pageNum: fields.page, pageSize: fields.size };
  if (path.endsWith('/getPage')) params = { ...body, ...query };
  const values = {
    ...names,
    action:
      fields.action ??
      body?.action ??
      (fn === 'managedLab.device' ? action : x.action),
    after: query.after,
    apiBase: '/api',
    assetName: x.form.assetName,
    body,
    command: body,
    condition: body,
    config: body,
    credentials:
      body?.credentials ??
      (body?.from || body?.job || body?.address ? undefined : body),
    cursor: x.lastEvent ?? query.after ?? fields.cursor ?? x.event?.cursor,
    data: body,
    device: fields.id,
    enabled: body?.enabled ?? x.enabled,
    expected: {
      taskId: fields.task,
      eventId: x.event?.eventId,
      eventCursor: fields.cursor,
    },
    filters: body,
    id:
      fields.id ??
      fields.taskId ??
      fields.task ??
      fields.evidenceId ??
      body?.id,
    idempotencyKey: x.key,
    ids: body,
    input: body,
    key: x.key,
    kind: body?.kind ?? x.kind,
    lab: path.includes('/lab/'),
    mode: fn.startsWith('search.') ? path.split('/')[4] : body?.mode,
    nodeKey: fields.serverId ?? x.node,
    onEvent: () => {},
    operation: last,
    opts: { after: query.after, onFrame() {}, signal },
    json: x.grant,
    prefix: '/api',
    pageNum: fields.page,
    pageSize: fields.size,
    paging: query,
    params,
    path: fn === 'evidenceMediaUrl' ? x.media : names.path,
    query: body,
    ruleId: fields.id ?? names.ruleId,
    selection: { ...query, ...fields },
    signal,
    target: fn === 'buildMediaPreviewUrls' ? query : body,
    taskId: fields.taskId ?? fields.task ?? names.taskId,
    token: x.token,
    values: body,
    window: body && { from: body.from, to: body.to },
  };
  if (fn === 'transitionPluginVersion') {
    const state = {
      approve: 'SELF_TESTED',
      publish: 'APPROVED',
      revoke: 'PUBLISHED',
    }[fields.action];
    values.target = { ...fields, state, revision: body.expectedRevision };
  }
  if (fn === 'uploadImageAsset') {
    values.file = new File([x.upload], x.form.file, { type: 'image/svg+xml' });
  }
  if (fn === 'saveOnvifCredentialRule' || fn === 'saveOnvif')
    values.id = fields.id;
  return row.args.map((name) => values[name]);
}

function inlineScope(row, signal) {
  const { input: x, path, file, method } = row;
  const { body, query, fields } = x;
  const vars = { ...body, ...query, ...fields };
  const scope = {
    signal,
    request: { signal },
    op: { signal },
    controller: { signal },
    ctl: { signal },
    props: {
      ...vars,
      route: path.endsWith('/route'),
      labFixture: path.includes('/lab/'),
      credentials: body?.credentials ?? body,
      cameraId: fields.id,
      run: fields.id,
      deviceId: fields.id ?? vars.deviceId,
    },
    a: query.from,
    b: query.to,
    action: path.split('/').at(-1),
    active: fields,
    before: query.before,
    limit: query.size === undefined ? undefined : Number(query.size),
    ticket: query.ticket,
    channel: { value: query.channelId },
    clip: vars,
    data: body,
    device: { value: query.deviceId },
    duplex: body?.duplex,
    event: {
      source: query.source,
      at: Number(query.millis) / 1000,
      eventId: fields.event,
    },
    id: fields.id,
    lane: fields.lane,
    pending: { body, key: x.key },
    platformId: query.platformId,
    previous: { version: body?.expectedVersion },
    remove: method === 'DELETE',
    replacement: { value: body?.password },
    rtc: { localDescription: body },
    selected: { value: body?.subject ?? x.subject ?? fields.id },
    state: { value: { enabled: !body?.enabled } },
    status: { lastExecutionId: fields.execution },
    substream: query.substream,
    t: fields,
    target: fields.id,
    value: file.includes('SipServerSettings')
      ? { ...body, revision: body?.expectedRevision }
      : body?.value,
  };
  if (x.audio)
    scope.data = Uint8Array.from(atob(x.audio), (c) => c.codePointAt(0));
  return scope;
}

async function invoke(row, modules, inline, signal) {
  const { fn, file, input: x } = row;
  if (file.endsWith('.vue')) {
    const scope = inlineScope(row, signal);
    const expression = inline[row.id](scope);
    if (row.id === 547_557_941) {
      // Browser transport probe for a projected local video URL.
      const stream = await fetch(expression, { signal, redirect: 'error' });
      return stream.blob();
    }
    if (row.id === 547_581_481) row.componentLimit = scope.pageLimit;
    if (row.id === 547_581_529) {
      // LegacyVisionTasks passes this computed offer URL to FacePreview.
      scope.props.offerUrl = expression;
      return inline[547_581_522](scope);
    }
    if (row.id === 547_581_539) {
      // Exercise the application's URL and header projections, without a player.
      const response = await fetch(expression.url, {
        headers: expression.headers,
        signal,
        redirect: 'error',
      });
      const payload = await response.blob();
      return {
        transportStatus: response.status,
        contentType: response.headers.get('content-type'),
        bytes: payload.size,
      };
    }
    return expression;
  }
  const module = modules[file];
  const [name, key] = fn.split('.');
  let api = module[name];
  if (name === 'createPlanApi') api = api('/api', () => x.token);
  if (name === 'visionEventTransport') api = api(x.fields.task);
  if (name === 'createFeedConnection') api = api(x.query.taskId);
  if (name === 'useSseEvents') {
    const sse = api(() => x.topics);
    try {
      sse.restart();
      await new Promise((resolve) => setTimeout(resolve, 100));
      return sse.status.value;
    } finally {
      sse.close();
    }
  }
  const method = key ? api[key] : api;
  if (typeof method !== 'function') throw new Error('CLIENT_EXPORT_MISSING');
  const args = argumentsFor(row, signal);
  if (fn === 'buildMediaPreviewUrls') {
    const urls = method(...args);
    const scope = inlineScope(row, signal);
    const headers = inline.previewHeaders(scope);
    if (row.method === 'POST') {
      scope.props.previewHeaders = headers;
      scope.props.url = urls.webrtc;
      const response = await inline.webrtc(scope);
      return { status: response.status, payload: await response.json() };
    }
    const stream = await fetch(urls.httpFlv, {
      headers,
      signal,
      redirect: 'error',
    });
    return stream.blob();
  }
  if (fn === 'projectReplayLocator') {
    const grant = method(...args);
    const approved = resolveHitReplay(
      grant,
      x.fields.task,
      x.event.eventId,
      location.origin,
    );
    if (!approved) throw new Error('Missing replay authorization');
    return loadReplayClip(approved.url, signal, x.token);
  }
  if (fn === 'visionEventTransport.replay') {
    const frames = [];
    args[1] = (frame) => frames.push(frame);
    await method(...args);
    return frames;
  }
  if (fn === 'evidenceMediaUrl') {
    const img = new Image();
    img.src = method(...args);
    await img.decode();
    return { image: img.naturalWidth > 0 && img.naturalHeight > 0 };
  }
  return method(...args);
}

async function hashBytes(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .map((n) => n.toString(16).padStart(2, '0'))
    .join('');
}

async function materialize(row, value) {
  if (row.fn === 'logoutApi')
    return { value: value.data, status: value.status };
  if (value instanceof Response) {
    const bytes = await value.arrayBuffer();
    return { status: value.status, bytes: bytes.byteLength };
  }
  if (typeof value === 'string' && value.startsWith('blob:')) {
    try {
      const response = await fetch(value);
      const bytes = await response.arrayBuffer();
      return {
        objectUrl: true,
        sha256: await hashBytes(bytes),
        bytes: bytes.byteLength,
      };
    } finally {
      URL.revokeObjectURL(value);
    }
  }
  if (value instanceof Blob || value?.blob instanceof Blob) {
    const blob = value instanceof Blob ? value : value.blob;
    return {
      contentType: blob.type,
      bytes: blob.size,
      sha256: await hashBytes(await blob.arrayBuffer()),
    };
  }

  return { value };
}

export function install(modules, inline) {
  globalThis.probe = async (row) => {
    globalThis.__input = row.input;
    globalThis.__signedOut = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const value = await invoke(row, modules, inline, controller.signal);
      return {
        ...(await materialize(row, value)),
        componentLimit: row.componentLimit,
      };
    } catch (error) {
      return {
        rejected: true,
        missingExport: error?.message === 'CLIENT_EXPORT_MISSING',
        category: error?.name,
        status: error?.status ?? error?.meta?.httpStatus,
        code: error?.meta?.businessCode ?? error?.code,
        signedOut: globalThis.__signedOut,
      };
    } finally {
      clearTimeout(timeout);
      delete globalThis.__input;
    }
  };
}
