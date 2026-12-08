// Only collect activity on the public production site.
(() => {
  if (!['artsangelsns.org', 'www.artsangelsns.org'].includes(location.hostname)
      || /\/editor(?:\/|$)/.test(location.pathname)) return;
  window.clarity = window.clarity || function () {
    (window.clarity.q = window.clarity.q || []).push(arguments);
  };
  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://www.clarity.ms/tag/zpzsj2yqbr';
  document.head.appendChild(script);
})();
