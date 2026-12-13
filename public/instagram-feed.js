(() => {
  const grid = document.getElementById('instagram-grid');
  if (!grid) return;
  const endpoint = new URL('instagram-feed.json', document.currentScript.src);
  const status = document.getElementById('instagram-status');
  let signature;
  async function refresh() {
    if (document.hidden) return;
    try {
      const response = await fetch(endpoint, {cache: 'no-store', signal: AbortSignal.timeout(15000)});
      if (!response.ok) throw new Error('Feed unavailable');
      const data = await response.json();
      if (!Array.isArray(data.posts)) throw new Error('Invalid feed');
      const posts = data.posts.slice(0, 81);
      if (!posts.length) return; // Keep the template until real posts are connected.
      const nextSignature = JSON.stringify(posts);
      if (signature === nextSignature) return;
      const cards = posts.map(post => {
        const url = new URL(post.url);
        if (url.protocol !== 'https:' || !['instagram.com', 'www.instagram.com'].includes(url.hostname)) throw new Error('Invalid post');
        if (new URL(post.image).protocol !== 'https:') throw new Error('Invalid image');
        const card = document.createElement('a');
        card.className = 'instagram-post';
        card.href = url.href;
        card.target = '_blank';
        card.rel = 'noopener noreferrer';
        const label = post.caption?.trim() || 'Arts Angels Instagram post';
        card.setAttribute('aria-label', label.slice(0, 200) + ' (opens on Instagram)');
        const image = document.createElement('img');
        image.src = post.image;
        image.alt = label.slice(0, 200);
        image.loading = 'lazy';
        image.decoding = 'async';
        image.addEventListener('error', () => {
          image.hidden = true;
          card.classList.add('instagram-post-unavailable');
        });
        const caption = document.createElement('span');
        caption.className = 'instagram-post-caption';
        caption.textContent = label.slice(0, 160);
        card.append(image, caption);
        if (post.type === 'VIDEO' || post.type === 'CAROUSEL_ALBUM') {
          const badge = document.createElement('span');
          badge.className = 'instagram-post-type';
          badge.textContent = post.type === 'VIDEO' ? 'Reel / video' : 'Photos';
          card.append(badge);
        }
        return card;
      });
      grid.replaceChildren(...cards);
      grid.hidden = !cards.length;
      status.hidden = !!cards.length;
      signature = nextSignature;
    } catch {
      // Retain the current grid if the network or feed is temporarily unavailable.
    }
  }
  refresh();
  setInterval(refresh, 60 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
})();
