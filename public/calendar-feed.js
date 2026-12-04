(() => {
  const savedURL = new URL('calendar-events.json', document.currentScript.src);
  const liveURL = 'https://arts-angels-calendar.artsangelsnorthshore.workers.dev/events';
  window.artsCalendarFeed = {
    subscribe(onData, onError = () => {}) {
      let busy = false, lastData, stopped = false;
      async function read(url) {
        const response = await fetch(url, {cache:'no-store', signal:AbortSignal.timeout(20000)});
        if (!response.ok) throw new Error('Calendar unavailable');
        const data = await response.json();
        if (!Array.isArray(data.events) || !data.rangeStart || !data.rangeEnd || !Number.isFinite(Date.parse(data.updatedAt))) throw new Error('Invalid calendar');
        // Keep the calendar marker as metadata, never as visible description text.
        return {...data, events: data.events.map(event => {
          const description = typeof event.description === 'string' ? event.description : '';
          const volunteer = /\[volunteer\]\s*$/i.test(description);
          return {...event, volunteer, description: volunteer ? description.replace(/\s*\[volunteer\]\s*$/i, '') : description};
        })};
      }
      async function refresh() {
        if (busy || stopped || document.hidden) return;
        busy = true;
        try {
          let data, saved = false;
          try { data = await read(liveURL); }
          catch (error) {
            if (lastData) { onError(error, true); return; }
            data = await read(savedURL); saved = true;
          }
          if (stopped) return;
          lastData = data;
          onData(data, saved);
        } catch (error) { if (!stopped) onError(error, Boolean(lastData)); }
        finally { busy = false; }
      }
      const timer = setInterval(refresh, 30000);
      document.addEventListener('visibilitychange', refresh);
      refresh();
      return {refresh, stop() { stopped = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); }};
    }
  };
})();
