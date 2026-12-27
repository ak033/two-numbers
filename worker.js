// Runs the learner's code away from the page, so an endless loop can be stopped.
// In:  {id, lang: 'python' | 'javascript', code, fn, tests: [{args, want}]}  or {warm: true}
// Out: {loading, bytes} | {ready} | {started, id} | {id, results, fatal}
let py;
let bytes = 0;

function loadPython() {
  if (py) return py;
  const realFetch = self.fetch.bind(self);
  // Count bytes as Pyodide downloads its own files, so the page can show progress.
  // Pyodide wants its standard library as a zip. It is kept here as plain source in py/stdlib.json,
  // so its request is answered with a zip built from that.
  self.fetch = async (url, options) => {
    const isLibrary = String(url).endsWith('/python_stdlib.zip');
    const res = await realFetch(isLibrary ? 'py/stdlib.json' : url, options);
    if (!res.ok || !res.body) return res;
    const counter = new TransformStream({
      transform(chunk, out) {
        bytes += chunk.byteLength;
        postMessage({ loading: true, bytes });
        out.enqueue(chunk);
      },
    });
    const counted = new Response(res.body.pipeThrough(counter), { status: res.status, headers: res.headers });
    return isLibrary ? new Response(zip(await counted.json())) : counted;
  };
  importScripts('py/pyodide.js');
  py = loadPyodide({ indexURL: new URL('py/', self.location.href).href }).then((p) => {
    self.fetch = realFetch;
    p.runPython(HARNESS);
    return p;
  });
  return py;
}

/* Builds an uncompressed zip from [{path, text}]. */
function zip(files) {
  const table = Uint32Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n;
  });
  const crc = (b) => {
    let c = ~0;
    for (const x of b) c = table[(c ^ x) & 255] ^ (c >>> 8);
    return ~c >>> 0;
  };
  const utf8 = new TextEncoder();
  const header = (size, fields) => {
    const v = new DataView(new ArrayBuffer(size));
    for (const [at, bytes, value] of fields) bytes === 4 ? v.setUint32(at, value, true) : v.setUint16(at, value, true);
    return new Uint8Array(v.buffer);
  };
  const DATE = 0x21; // 1 January 1980, the earliest a zip can hold
  const body = [], index = [];
  let offset = 0, indexSize = 0;
  for (const { path, text } of files) {
    const name = utf8.encode(path), data = utf8.encode(text), sum = crc(data);
    body.push(header(30, [[0, 4, 0x04034b50], [4, 2, 20], [12, 2, DATE], [14, 4, sum], [18, 4, data.length], [22, 4, data.length], [26, 2, name.length]]), name, data);
    index.push(header(46, [[0, 4, 0x02014b50], [4, 2, 20], [6, 2, 20], [14, 2, DATE], [16, 4, sum], [20, 4, data.length], [24, 4, data.length], [28, 2, name.length], [42, 4, offset]]), name);
    offset += 30 + name.length + data.length;
    indexSize += 46 + name.length;
  }
  const end = header(22, [[0, 4, 0x06054b50], [8, 2, files.length], [10, 2, files.length], [12, 4, indexSize], [16, 4, offset]]);
  return new Blob([...body, ...index, end]);
}

const HARNESS = `
import json, sys, io, copy, traceback

def _explain(e):
    if isinstance(e, SyntaxError):
        return f"{type(e).__name__}: {e.msg} (line {e.lineno})"
    lines = [f.lineno for f in traceback.extract_tb(e.__traceback__) if f.filename == "your_code"]
    where = f" (line {lines[-1]})" if lines else ""
    return f"{type(e).__name__}: {e}{where}"

def _same(a, b):
    if isinstance(a, tuple):
        a = list(a)
    if isinstance(a, bool) != isinstance(b, bool):
        return False
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_same(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_same(a[k], b[k]) for k in a)
    return a == b

def _run(payload):
    job = json.loads(payload)
    real = sys.stdout
    space = {"__name__": "your_code"}
    results = []
    try:
        sys.stdout = io.StringIO()
        try:
            exec(compile(job["code"], "your_code", "exec"), space)
        except BaseException as e:
            return json.dumps({"fatal": _explain(e)})
        fn = space.get(job["fn"])
        if not callable(fn):
            return json.dumps({"fatal": f"No function called {job['fn']} was found."})
        for t in job["tests"]:
            sys.stdout = io.StringIO()
            try:
                got = fn(*copy.deepcopy(t["args"]))
                r = {"ok": _same(got, t["want"]), "got": repr(got)}
            except BaseException as e:
                r = {"ok": False, "error": _explain(e)}
            r["out"] = sys.stdout.getvalue()[:1000]
            results.append(r)
        return json.dumps({"results": results})
    finally:
        sys.stdout = real
`;

function same(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((k) => k in b && same(a[k], b[k]));
}

function show(value) {
  try {
    const text = JSON.stringify(value);
    return text === undefined ? String(value) : text;
  } catch {
    return String(value);
  }
}

function runJavaScript({ code, fn, tests }) {
  let out = '';
  const log = (...a) => { out += a.map((x) => (typeof x === 'string' ? x : show(x))).join(' ') + '\n'; };
  let f;
  try {
    f = new Function('console', `${code}\n;return typeof ${fn} === 'function' ? ${fn} : null;`)({ log, error: log, warn: log });
  } catch (e) {
    return { fatal: String(e) };
  }
  if (!f) return { fatal: `No function called ${fn} was found.` };
  return {
    results: tests.map((t) => {
      out = '';
      try {
        const got = f(...structuredClone(t.args));
        return { ok: same(got, t.want), got: show(got), out: out.slice(0, 1000) };
      } catch (e) {
        return { ok: false, error: String(e), out: out.slice(0, 1000) };
      }
    }),
  };
}

self.onmessage = async ({ data }) => {
  try {
    if (data.warm || data.lang === 'python') {
      const p = await loadPython();
      postMessage({ ready: true });
      if (data.warm) return;
      postMessage({ started: true, id: data.id });
      const run = p.globals.get('_run');
      postMessage({ id: data.id, ...JSON.parse(run(JSON.stringify(data))) });
      run.destroy();
    } else {
      postMessage({ started: true, id: data.id });
      postMessage({ id: data.id, ...runJavaScript(data) });
    }
  } catch (e) {
    postMessage({ id: data.id, broken: true, fatal: 'Python could not start: ' + e });
  }
};
