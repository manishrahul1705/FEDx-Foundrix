class PcmCaptureProcessor extends AudioWorkletProcessor {
  process(inputs) {
    const channels = inputs[0];
    if (channels?.length && channels[0].length) {
      const mono = new Float32Array(channels[0].length);
      for (const channel of channels) for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / channels.length;
      this.port.postMessage(mono, [mono.buffer]);
    }
    // Outputs stay silent. The connected zero-gain node only keeps capture active.
    return true;
  }
}
registerProcessor('metallisense-pcm-capture', PcmCaptureProcessor);
