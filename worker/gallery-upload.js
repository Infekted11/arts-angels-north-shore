// Validate and forward encrypted photo parts without buffering a whole image.
export function galleryUploadStream(body, {privatePart, legacy = false, limit}) {
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  let length = 0, carry = '', header = '', started = false, tail = '', cipherLength = 0;
  const invalid = () => { throw new Error('Invalid gallery image data.'); };
  const writePrivate = (text, controller) => {
    let output = text;
    if (!started) {
      header += text;
      if (header.length < 56) return;
      const match = header.match(/^\{"version":1,"iv":"[A-Za-z0-9+/]{16}","data":"/);
      if (!match) invalid();
      text = header.slice(match[0].length); output = header; header = ''; started = true;
    }
    const pending = tail + text;
    const data = pending.slice(0, Math.max(0, pending.length - 2));
    tail = pending.slice(-2);
    if (!/^[A-Za-z0-9+/=]*$/.test(data)) invalid();
    cipherLength += data.length;
    controller.enqueue(encoder.encode(output.replace(/["\\]/g, '\\$&')));
  };
  return body.pipeThrough(new TransformStream({
    start(controller) {
      controller.enqueue(encoder.encode(`{"encoding":"${privatePart ? 'utf-8' : 'base64'}","content":"`));
    },
    transform(chunk, controller) {
      length += chunk.byteLength;
      if (length > limit) throw new Error('Image upload is too large.');
      const text = decoder.decode(chunk);
      if (!privatePart) {
        if (!/^[A-Za-z0-9+/=]*$/.test(text)) invalid();
        controller.enqueue(chunk); return;
      }
      if (!legacy) { writePrivate(text, controller); return; }
      if (!/^[A-Za-z0-9+/=]*$/.test(text)) invalid();
      const encoded = carry + text, end = encoded.length - encoded.length % 4;
      carry = encoded.slice(end);
      if (end) writePrivate(atob(encoded.slice(0, end)), controller);
    },
    flush(controller) {
      if (!length || carry || privatePart && (!started || tail !== '"}' || cipherLength < 24 || cipherLength % 4)) invalid();
      controller.enqueue(encoder.encode('"}'));
    }
  }));
}
