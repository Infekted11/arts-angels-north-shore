// Use Google's live calendar, with a readable schedule on smaller screens.
const frame = document.querySelector('.arts-calendar-frame');
if (frame) {
  const narrow = window.matchMedia('(max-width: 600px)');
  const updateView = () => {
    const url = new URL(frame.src);
    const mode = narrow.matches ? 'AGENDA' : 'MONTH';
    if (url.searchParams.get('mode') !== mode) {
      url.searchParams.set('mode', mode);
      frame.src = url.href;
    }
  };
  updateView();
  narrow.addEventListener('change', updateView);
}
