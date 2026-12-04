// Validate and forward encrypted photo parts without buffering a whole image.
export function galleryUploadStream(body, {privatePart, legacy = false, limit}) {
  const encoder = new TextEncoder(), decoder = new TextDecoder();
  let length=0,carry='',header='',started=false,tail='',cipherLength=0;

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

// Inspect only the small envelope header; keep the bulk body in native streams.
export async function preparedGalleryUploadStream(body, {privatePart}) {
  const [inspect,forward]=body.tee(),reader=inspect.getReader();
  const decoder=new TextDecoder();let prefix='';
  try {
    while(prefix.length<(privatePart?128:35)){
      const {value,done}=await reader.read();
      if(done)throw new Error('Invalid gallery image data.');
      prefix+=decoder.decode(value.subarray(0,Math.max(0,256-prefix.length)));
    }
    const valid=privatePart
      ? /^\{"encoding":"utf-8","content":"\{\\"version\\":1,\\"iv\\":\\"[A-Za-z0-9+/]{16}\\",\\"data\\":\\"[A-Za-z0-9+/=]{24}/.test(prefix)
      : /^\{"encoding":"base64","content":"[A-Za-z0-9+/=]+/.test(prefix);
    if(!valid)throw new Error('Invalid gallery image data.');
    return forward;
  }catch(error){forward.cancel().catch(()=>{});throw error;}
  finally{reader.cancel().catch(()=>{});}
}
