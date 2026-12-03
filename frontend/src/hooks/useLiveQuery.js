import { useCallback, useEffect, useRef, useState } from 'react';

export function useLiveQuery(load, enabled = true) {
  const [result, setResult] = useState({});
  const schedule = useRef(null);
  const refresh = useCallback(() => schedule.current?.(), []);

  useEffect(() => {
    if (!enabled) return;
    let request;
    let timer;
    const run = async () => {
      request?.abort();
      const controller = new AbortController();
      request = controller;
      setResult((previous) => ({ load, data: previous.load === load ? previous.data : undefined, loading: true }));
      try {
        const data = await load(controller.signal);
        if (!controller.signal.aborted) setResult({ load, data, loading: false });
      } catch (error) {
        if (!controller.signal.aborted) setResult({ load, error, loading: false });
      }
    };
    schedule.current = () => {
      clearTimeout(timer);
      timer = setTimeout(run, 120);
    };
    schedule.current();
    return () => {
      clearTimeout(timer);
      request?.abort();
      schedule.current = null;
    };
  }, [load, enabled]);

  return { ...(result.load === load ? result : { loading: enabled }), refresh };
}
