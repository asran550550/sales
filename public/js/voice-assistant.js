const VoiceAssistant = {
  recognition: null,
  speaking: false,
  listening: false,
  wakeLock: null,
  microphoneStream: null,
  recognitionPausedForSpeech: false,
  recognitionRetryCount: 0,
  lastRecognitionError: '',
  audioContext: null,
  analyser: null,
  conversationHistory: [],
  pendingInterim: '',
  lastProcessedText: '',
  processedAt: 0,
  processingTranscript: false,
  interimTimer: null,
  mediaRecorder: null,
  mediaChunks: [],
  mediaSegmentTimer: null,
  isSendingAudio: false,
  suppressMicUntil: 0,
  transcripts: [],

  init() {
    this.injectStyles();
    this.bindEvents();
  },

  injectStyles() {
    if (document.getElementById('voice-assistant-styles')) return;
    const style = document.createElement('style');
    style.id = 'voice-assistant-styles';
    style.textContent = `
      .voice-assistant-button { border-radius: 999px !important; gap: .45rem !important; }
      .voice-assistant-button.listening { background: var(--danger) !important; color: #fff !important; animation: voicePulse 1.5s infinite; }
      .voice-assistant-panel { position: fixed; z-index: 250; inset: 0; width: 100vw; height: 100dvh; max-height: none; background: var(--bg-card); border: 0; border-radius: 0; box-shadow: none; display: none; flex-direction: column; overflow: hidden; }
      .voice-assistant-panel.open { display: flex; }
      .voice-assistant-header { display:flex; align-items:center; justify-content:space-between; gap:.75rem; padding:.85rem 1.25rem; background:var(--primary-gradient); color:#fff; }
      .voice-assistant-header strong { font-size:1rem; }
      .voice-assistant-header button { border:0; background:rgba(255,255,255,.18); color:#fff; border-radius:999px; width:32px; height:32px; cursor:pointer; }
      .voice-assistant-status { padding:.65rem 1rem; color:var(--text-secondary); border-bottom:1px solid var(--border-light); font-size:.84rem; }
      .voice-assistant-status.listening { color:var(--danger); font-weight:700; }
      .voice-assistant-log { min-height:0; flex:1; max-height:none; overflow-y:auto; padding:1.25rem max(1.25rem, env(safe-area-inset-right)) 1.25rem max(1.25rem, env(safe-area-inset-left)); display:flex; flex-direction:column; gap:.75rem; }
      .voice-message { max-width:min(760px, 88%); padding:.75rem 1rem; border-radius:.75rem; line-height:1.75; white-space:pre-line; font-size:1rem; }
      .voice-message.user { align-self:flex-end; background:var(--primary-light); color:var(--text-primary); }
      .voice-message.assistant { align-self:flex-start; background:var(--accent-light); color:var(--text-primary); }
      .voice-assistant-actions { display:grid; grid-template-columns:1fr 1fr 1fr; gap:.65rem; padding:.85rem 1rem; border-top:1px solid var(--border-light); }
      .voice-assistant-actions button { min-height:42px; }
      @keyframes voicePulse { 0%,100%{box-shadow:0 0 0 0 rgba(239,68,68,.35)} 50%{box-shadow:0 0 0 8px rgba(239,68,68,0)} }
      @media (max-width: 640px) { .voice-assistant-panel { inset:0; width:100vw; height:100dvh; } .voice-assistant-header { padding-top:calc(.85rem + env(safe-area-inset-top)); } .voice-assistant-button span { display:none; } .voice-assistant-actions { padding-bottom:calc(.85rem + env(safe-area-inset-bottom)); } .voice-assistant-log { padding:.85rem 1rem; } .voice-message { max-width:92%; font-size:.92rem; } }
    `;
    document.head.appendChild(style);
  },

  bindEvents() {
    const button = document.getElementById('btn-voice-assistant');
    const panel = document.getElementById('voice-assistant-panel');
    document.getElementById('btn-voice-assistant-close')?.addEventListener('click', () => panel?.classList.remove('open'));
    document.getElementById('btn-voice-assistant-start')?.addEventListener('click', () => this.startListening());
    document.getElementById('btn-voice-assistant-stop')?.addEventListener('click', () => this.stopListening());
    document.getElementById('btn-voice-assistant-speak')?.addEventListener('click', () => this.repeatLastResponse());
    document.getElementById('form-voice-assistant-text')?.addEventListener('submit', (event) => {
      event.preventDefault();
      const input = document.getElementById('input-voice-assistant-text');
      const text = input?.value.trim();
      if (!text) return;
      input.value = '';
      this.handleTranscript(text);
    });
    button?.addEventListener('click', () => {
      panel?.classList.add('open');
      if (!this.listening) this.startListening();
      else this.stopListening();
    });

    document.addEventListener('visibilitychange', () => {
      if (!document.hidden && this.listening) this.ensureRecognitionRunning();
    });
  },

  isSupported() {
    return !!(window.SpeechRecognition || window.webkitSpeechRecognition) && 'speechSynthesis' in window;
  },

  setupRecognition() {
    if (this.recognition) return;
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!Recognition) return;
    const recognition = new Recognition();
    recognition.lang = 'ar-EG';
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    recognition.onstart = () => {
      this.listening = true;
      this.recognitionRetryCount = 0;
      this.setStatus('ميكو تستمع الآن. تكلم بصوت واضح.');
      this.updateListeningUi();
    };
    recognition.onend = () => {
      if (this.listening && !this.recognitionPausedForSpeech) {
        if (this.pendingInterim && !this.processingTranscript) {
          const interim = this.pendingInterim;
          this.pendingInterim = '';
          window.setTimeout(() => this.handleTranscript(interim), 100);
        }
        this.recognitionRetryCount += 1;
        const delay = Math.min(1500, 250 * this.recognitionRetryCount);
        window.setTimeout(() => this.ensureRecognitionRunning(), delay);
      } else {
        this.updateListeningUi();
      }
    };
    recognition.onerror = (event) => {
      this.lastRecognitionError = event.error || '';
      if (event.error === 'not-allowed') {
        this.stopListening();
        this.addMessage('assistant', 'لم يتم السماح باستخدام الميكروفون. فعّل إذن الميكروفون للمتصفح وحاول مرة أخرى.');
        this.speak('لم يتم السماح باستخدام الميكروفون');
      } else if (event.error === 'service-not-allowed') {
        this.stopListening();
        const message = 'خدمة التعرف الصوتي مقيدة في هذا المتصفح أو الجهاز.';
        this.addMessage('assistant', message);
        this.speak(message);
      } else if (event.error === 'audio-capture') {
        this.stopListening();
        const message = 'لا يوجد ميكروفون متاح أو يستخدمه تطبيق آخر.';
        this.addMessage('assistant', message);
        this.speak(message);
      } else if (event.error === 'network') {
        const message = 'تعذر اتصال ميكو بخدمة التعرف الصوتي بسبب الشبكة. تحقق من الإنترنت وانتظر ثواني قبل الكلام.';
        this.addMessage('assistant', message);
        this.speak(message);
      } else if (event.error === 'no-speech') {
        this.setStatus('لم أسمع صوتاً. اقترب من الميكروفون واضغط ميكو مرة أخرى.');
      } else if (event.error === 'aborted') {
        if (this.listening) window.setTimeout(() => this.ensureRecognitionRunning(), 500);
      } else {
        const message = `تعذر تشغيل التعرف الصوتي (${event.error || 'خطأ غير معروف'}).`;
        this.setStatus(message);
        this.addMessage('assistant', message);
      }
    };
    recognition.onnomatch = () => {
      this.setStatus('سمعت صوتاً لكن لم أتعرف على الكلمات. أعِد الكلام بهدوء أو استخدم الكتابة.');
      this.addMessage('assistant', 'لم أتعرف على الكلمات بوضوح. ممكن تقولها تاني أو تكتب سؤالك هنا.');
    };
    recognition.onresult = (event) => {
      let interim = '';
      for (let index = event.resultIndex; index < event.results.length; index++) {
        const transcript = event.results[index][0].transcript.trim();
        if (event.results[index].isFinal) {
          if (this.interimTimer) {
            window.clearTimeout(this.interimTimer);
            this.interimTimer = null;
          }
          this.pendingInterim = '';
          this.handleTranscript(transcript);
        } else {
          interim = transcript;
          this.pendingInterim = transcript;
        }
      }
      if (interim) {
        this.setStatus(`أسمع: ${interim}`);
        if (this.interimTimer) window.clearTimeout(this.interimTimer);
        this.interimTimer = window.setTimeout(() => {
          const heard = this.pendingInterim;
          this.pendingInterim = '';
          this.interimTimer = null;
          if (heard && !this.processingTranscript) this.handleTranscript(heard);
        }, 900);
      }
    };
    this.recognition = recognition;
  },

  ensureRecognitionRunning() {
    if (!this.listening || !this.recognition || this.recognitionPausedForSpeech) return;
    try { this.recognition.start(); } catch (_) {}
  },

  async startListening() {
    if (!this.isSupported()) {
      const message = 'ميكو تحتاج إلى متصفح Chrome أو Edge حديث على الهاتف أو الكمبيوتر.';
      this.addMessage('assistant', message);
      this.setStatus(message);
      return;
    }
    if (!window.isSecureContext) {
      const message = 'لا يمكن تشغيل الميكروفون إلا عبر HTTPS أو localhost.';
      this.addMessage('assistant', message);
      this.setStatus(message);
      return;
    }
    this.setupRecognition();
    if (!this.recognition) return;
    this.listening = true;
    this.updateListeningUi();
    this.setStatus('جاري الاستماع...');
    this.ensureRecognitionRunning();
    this.requestWakeLock();

    if (navigator.mediaDevices?.getUserMedia && !this.microphoneStream) {
      navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true }
      }).then(stream => {
        this.microphoneStream = stream;
        this.startMicrophoneMonitor(stream);
        this.startMediaRecorder(stream);
      }).catch(() => {
        const message = 'لم يتم منح إذن الميكروفون. افتح إعدادات الموقع ثم اسمح بالميكروفون واضغط ميكو مرة أخرى.';
        this.setStatus(message);
        this.addMessage('assistant', message);
      });
    }
  },

  startMicrophoneMonitor(stream) {
    try {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) return;
      if (!this.audioContext) this.audioContext = new AudioContextClass();
      const source = this.audioContext.createMediaStreamSource(stream);
      this.analyser = this.audioContext.createAnalyser();
      this.analyser.fftSize = 256;
      source.connect(this.analyser);
      const samples = new Uint8Array(this.analyser.frequencyBinCount);
      let detectedVoice = false;
      const monitor = () => {
        if (!this.listening || !this.analyser) return;
        this.analyser.getByteTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) {
          const centered = (sample - 128) / 128;
          sum += centered * centered;
        }
        const level = Math.sqrt(sum / samples.length);
        if (level > 0.035) {
          if (!detectedVoice) {
            detectedVoice = true;
            this.setStatus('تم استقبال صوت من الميكروفون. تكلم بأمر واضح.');
          }
        } else if (detectedVoice) {
          detectedVoice = false;
          this.setStatus('ميكو تستمع الآن.');
        }
        window.requestAnimationFrame(monitor);
      };
      window.requestAnimationFrame(monitor);
    } catch (_) {}
  },

  startMediaRecorder(stream) {
    if (!window.MediaRecorder) {
      this.setStatus('التسجيل المباشر غير مدعوم؛ استخدم ميزة التعرف النصي في المتصفح.');
      return;
    }
    const preferredTypes = ['audio/webm;codecs=opus', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus'];
    const mimeType = preferredTypes.find(type => MediaRecorder.isTypeSupported(type)) || '';
    try {
      this.mediaRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      this.mediaChunks = [];
      this.mediaRecorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) this.mediaChunks.push(event.data);
      };
      this.mediaRecorder.onstop = () => {
        const chunks = this.mediaChunks.splice(0);
        if (chunks.length && this.listening && !this.speaking && Date.now() >= this.suppressMicUntil) {
          this.sendRecordedAudio(chunks);
        }
        if (this.listening && !this.speaking && !this.recognitionPausedForSpeech && !this.mediaRecorder?.recordingRestartBlocked) {
          this.restartMediaRecorder();
        }
      };
      this.mediaRecorder.start(500);
      this.mediaSegmentTimer = window.setInterval(() => {
        if (!this.listening) return;
        if (this.mediaRecorder && this.mediaRecorder.state === 'recording') this.mediaRecorder.stop();
      }, 10000);
      this.setStatus('ميكو تسجل الصوت وترسله للفهم الآن.');
    } catch (_) {
      this.mediaRecorder = null;
      this.setStatus('تعذر تسجيل الصوت المباشر. يمكنك استخدام حقل الكتابة.');
    }
  },

  restartMediaRecorder() {
    if (!this.microphoneStream || !this.listening) return;
    const mimeType = this.mediaRecorder?.mimeType || '';
    try {
      this.mediaRecorder = new MediaRecorder(this.microphoneStream, mimeType ? { mimeType } : undefined);
      this.mediaChunks = [];
      this.mediaRecorder.ondataavailable = event => {
        if (event.data && event.data.size > 0) this.mediaChunks.push(event.data);
      };
      this.mediaRecorder.onstop = () => {
        const chunks = this.mediaChunks.splice(0);
        if (chunks.length && this.listening && !this.speaking && Date.now() >= this.suppressMicUntil) {
          this.sendRecordedAudio(chunks);
        }
        if (this.listening && !this.speaking && !this.recognitionPausedForSpeech) this.restartMediaRecorder();
      };
      this.mediaRecorder.start(500);
    } catch (_) {
      this.mediaRecorder = null;
    }
  },

  async sendRecordedAudio(chunks) {
    if (!chunks.length || this.isSendingAudio) return;
    this.isSendingAudio = true;
    this.setStatus('جاري فهم الصوت وإرسال الرد...');
    try {
      const mimeType = this.mediaRecorder?.mimeType || chunks[0].type || 'audio/webm';
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size < 300) {
        this.setStatus('لم تُسجَّل عبارة مسموعة. تكلم بصوت واضح لمدة ثانيتين على الأقل.');
        return;
      }
      const base64 = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('تعذر قراءة تسجيل الصوت'));
        reader.readAsDataURL(blob);
      });
      if (!base64) throw new Error('تسجيل الصوت فارغ');

      const [materials, products, production, invoices, settings, salesReps] = await Promise.all([
        db.getAll('materials'),
        db.getAll('products'),
        db.getAll('production'),
        db.getAll('invoices'),
        db.getAll('settings'),
        db.getAll('salesReps')
      ]);
      const settingsObject = {};
      (settings || []).forEach(setting => { settingsObject[setting.key] = setting.value; });
      const snapshot = {
        app: 'Rose Cosmetics',
        currency: settingsObject.appConfig?.currency || 'ج.م',
        storeName: settingsObject.appConfig?.storeName || '',
        materials,
        products,
        production,
        invoices,
        salesReps,
        settings: settingsObject
      };
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 30000);
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: 'استمع للعبارة الصوتية باللهجة المصرية وأجب بها ووفقاً لبيانات البرنامج.',
          audioBase64: base64,
          audioMimeType: mimeType,
          snapshot,
          history: this.conversationHistory
        })
      });
      window.clearTimeout(timeoutId);
      const result = await response.json().catch(() => ({}));
      if (!response.ok || !result.reply) throw new Error(result.error || 'تعذر الرد على التسجيل الصوتي');
      const reply = result.reply.trim();
      this.conversationHistory.push({ role: 'assistant', text: reply });
      this.conversationHistory = this.conversationHistory.slice(-12);
      this.lastResponse = reply;
      this.addMessage('assistant', reply);
      this.speak(reply);
      this.setStatus('تم الرد على التسجيل الصوتي.');
    } catch (error) {
      const message = error.name === 'AbortError'
        ? 'استغرق فهم الصوت وقتاً أطول من المعتاد. أعد الالجملة أو استخدم الكتابة.'
        : 'تعذر فهم التسجيل الصوتي حالياً. أعد الالجملة بهدوء أو استخدم الكتابة.';
      this.lastResponse = message;
      this.addMessage('assistant', message);
      this.speak(message);
      this.setStatus(message);
    } finally {
      this.isSendingAudio = false;
      if (this.listening) window.setTimeout(() => this.ensureRecognitionRunning(), 500);
    }
  },

  stopListening() {
    this.listening = false;
    this.recognitionPausedForSpeech = false;
    this.suppressMicUntil = 0;
    if (this.recognition) {
      try { this.recognition.stop(); } catch (_) {}
    }
    if (this.microphoneStream) {
      this.microphoneStream.getTracks().forEach(track => track.stop());
      this.microphoneStream = null;
    }
    if (this.mediaSegmentTimer) {
      window.clearTimeout(this.mediaSegmentTimer);
      this.mediaSegmentTimer = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try { this.mediaRecorder.stop(); } catch (_) {}
    }
    this.mediaRecorder = null;
    this.mediaChunks = [];
    this.analyser = null;
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    this.releaseWakeLock();
    this.updateListeningUi();
    this.setStatus('تم إيقاف الاستماع.');
  },

  async requestWakeLock() {
    if (!('wakeLock' in navigator) || document.hidden) return;
    try {
      this.wakeLock = await navigator.wakeLock.request('screen');
      this.wakeLock.addEventListener('release', () => { this.wakeLock = null; });
    } catch (_) {}
  },

  async releaseWakeLock() {
    if (!this.wakeLock) return;
    try { await this.wakeLock.release(); } catch (_) {}
    this.wakeLock = null;
  },

  updateListeningUi() {
    const status = document.getElementById('voice-assistant-status');
    const topButton = document.getElementById('btn-voice-assistant');
    status?.classList.toggle('listening', this.listening);
    topButton?.classList.toggle('listening', this.listening);
  },

  setStatus(text) {
    const status = document.getElementById('voice-assistant-status');
    if (status) status.textContent = text;
  },

  addMessage(role, text) {
    const log = document.getElementById('voice-assistant-log');
    if (!log) return;
    const item = document.createElement('div');
    item.className = `voice-message ${role}`;
    item.textContent = text;
    log.appendChild(item);
    log.scrollTop = log.scrollHeight;
  },

  normalize(text) {
    return String(text || '')
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ى/g, 'ي')
      .replace(/ة/g, 'ه')
      .replace(/[^\u0600-\u06FFa-zA-Z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .toLowerCase();
  },

  stripWakeWords(text) {
    return this.normalize(text)
      .replace(/^يا\s*(ميكو|مساعد|مساعده|موسا)?\s*/, '')
      .replace(/^(ميكو|مساعد|مساعده)\s*/, '')
      .trim();
  },

  levenshtein(first, second) {
    if (!first) return second ? second.length : 0;
    if (!second) return first.length;
    const previous = Array.from({ length: second.length + 1 }, (_, index) => index);
    for (let i = 1; i <= first.length; i++) {
      let diagonal = previous[0];
      previous[0] = i;
      for (let j = 1; j <= second.length; j++) {
        const old = previous[j];
        previous[j] = Math.min(previous[j] + 1, previous[j - 1] + 1, diagonal + (first[i - 1] === second[j - 1] ? 0 : 1));
        diagonal = old;
      }
    }
    return previous[second.length];
  },

  findBestByName(items, text, nameField = 'name') {
    const normalizedText = this.normalize(text);
    let best = null;
    let bestScore = 0;
    for (const item of items || []) {
      const name = this.normalize(String(item[nameField] || '').replace(/\bجم\b/g, 'جرام'));
      if (!name) continue;
      let score = 0;
      if (normalizedText.includes(name)) score = name.length + 100;
      else {
        const words = name.split(' ').filter(word => word.length >= 2);
        score = words.filter(word => normalizedText.includes(word)).length;
        for (const spoken of normalizedText.split(' ').filter(word => word.length >= 4)) {
          if (this.levenshtein(spoken, name) <= 2) score += 2;
          for (const word of words) {
            if (this.levenshtein(spoken, word) <= 1) score += 2;
          }
        }
      }
      if (/مرطب/.test(normalizedText) && /شفايف|شفاه|lips?|lip/.test(normalizedText) &&
          /مرطب/.test(name) && /شفايف|شفاه|lips?|lip/.test(name)) {
        score += 50;
      }
      const spokenWeight = normalizedText.match(/(\d+(?:[.,]\d+)?)\s*(جرام|جم)/);
      if (spokenWeight && Number(spokenWeight[1]) === Number(item.netWeight)) score += 30;
      if (score > bestScore) {
        best = item;
        bestScore = score;
      }
    }
    return bestScore > 0 ? best : null;
  },

  async handleTranscript(rawText) {
    const text = rawText.trim();
    if (!text) return;
    const now = Date.now();
    const normalizedText = this.normalize(text);
    if (normalizedText === this.lastProcessedText && now - this.processedAt < 2500) return;
    this.lastProcessedText = normalizedText;
    this.processedAt = now;
    this.processingTranscript = true;
    this.addMessage('user', text);
    const command = this.stripWakeWords(text);
    this.setStatus(`جاري البحث عن: ${text}`);
    this.speakHint = null;

    try {
      const [materials, products, production, invoices, settings, salesReps] = await Promise.all([
        db.getAll('materials'),
        db.getAll('products'),
        db.getAll('production'),
        db.getAll('invoices'),
        db.getAll('settings'),
        db.getAll('salesReps')
      ]);
      const settingsObject = {};
      (settings || []).forEach(setting => {
        settingsObject[setting.key] = setting.value;
      });
      const snapshot = {
        app: 'Rose Cosmetics',
        currency: settingsObject.appConfig?.currency || 'ج.م',
        storeName: settingsObject.appConfig?.storeName || '',
        materials,
        products,
        production,
        invoices,
        salesReps,
        settings: settingsObject
      };
      this.setStatus('جاري إرسال سؤالك إلى ميكو الذكية...');
      const controller = new AbortController();
      const timeoutId = window.setTimeout(() => controller.abort(), 30000);
      const response = await fetch('/api/assistant/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          message: text,
          snapshot,
          history: this.conversationHistory
        })
      });
      window.clearTimeout(timeoutId);
      const result = await response.json().catch(() => ({}));
      if (response.ok && result.reply) {
        const reply = result.reply.trim();
        this.conversationHistory.push({ role: 'user', text });
        this.conversationHistory.push({ role: 'assistant', text: reply });
        this.conversationHistory = this.conversationHistory.slice(-12);
        this.lastResponse = reply;
        this.addMessage('assistant', reply);
        this.speak(reply);
        this.processingTranscript = false;
        return;
      }
      throw new Error(result.error || 'تعذر الوصول إلى ميكو الذكية');
    } catch (error) {
      const fallback = 'تعذر الاتصال بميكو الذكية حالياً. حاولي مرة أخرى أو استخدمي حقل الكتابة عندما يكون الإنترنت متاحاً.';
      console.warn('Miko Gemini fallback:', error.message);
      this.lastResponse = fallback;
      this.addMessage('assistant', fallback);
      this.speak(fallback);
      this.processingTranscript = false;
      return;
    }

    if (/عدل|تعديل|غير|حذف|امسح|اضف|أضف|اصنع|تصنيع|شحن|تزويد|نفذ بيع|اعمل فاتوره|اعمل فاتورة|افتح/.test(command)) {
      const response = 'أنا مساعد للقراءة والاستعلام فقط. لا أستطيع تعديل البرنامج أو تنفيذ إضافة أو حذف أو تصنيع أو بيع.';
      this.lastResponse = response;
      this.addMessage('assistant', response);
      this.speak(response);
      this.processingTranscript = false;
      return;
    }

    if (/توقف|ايقاف|وقف الاستماع|اقفل المساعد/.test(command)) {
      const response = 'تم إيقاف الاستماع.';
      this.addMessage('assistant', response);
      this.speak(response);
      this.stopListening();
      this.processingTranscript = false;
      return;
    }
    if (/كرر|عيد|قولها تاني/.test(command)) {
      this.repeatLastResponse();
      this.processingTranscript = false;
      return;
    }

    const [products, materials, invoices, reps] = await Promise.all([
      db.getAll('products'),
      db.getAll('materials'),
      db.getAll('invoices'),
      db.getAll('salesReps')
    ]);

    let response = '';

    if (!response && /(تركيبه|تركيب|مكونات|محتويات|املي|إملي|مليني|اقرا|اقرأ)/.test(command)) {
      const product = this.findBestByName(products, command);
      if (product) {
        const targetMatch = command.match(/(\d+(?:[.,]\d+)?)\s*(جرام|جرام)/);
        const targetWeight = targetMatch ? Number(targetMatch[1].replace(',', '.')) : Number(product.netWeight) || 0;
        const baseWeight = Number(product.netWeight) || 0;
        const scale = baseWeight > 0 && targetWeight > 0 ? targetWeight / baseWeight : 1;
        const ingredients = (product.ingredients || []).map(ingredient => {
          const grams = (Number(ingredient.grams) || 0) * scale;
          return `${ingredient.materialName || 'مادة خام'}: ${this.formatNumber(grams)} جرام`;
        });
        response = `تركيبة ${product.name}${targetWeight ? ` بوزن ${this.formatNumber(targetWeight)} جرام` : ''}:\n${ingredients.join('\n')}`;
      } else {
        response = 'لم أجد منتجاً بهذا الاسم. قل اسم منتج مسجل بوضوح، مثل: اقرأ تركيبة اسم المنتج.';
      }
    }

    if (!response && /(رصيد|متوفر|كمية|متاح).*(خامه|ماده|زيت|زبد)/.test(command)) {
      const material = this.findBestByName(materials, command);
      if (material) response = `رصيد ${material.name} الحالي ${this.formatNumber(Number(material.stockGrams) || 0)} جرام، أي ${this.formatNumber((Number(material.stockGrams) || 0) / 1000)} كجرام.`;
      else response = 'لم أحدد اسم المادة الخام. قل: كم رصيد اسم المادة.';
    }

    if (!response && /(رصيد|متوفر|كمية|متاح)/.test(command) && !/نواقص|نافد|منخفض/.test(command)) {
      const product = this.findBestByName(products, command);
      if (product) response = `رصيد ${product.name} الحالي ${this.formatNumber(Number(product.stockUnits) || 0)} عبوة.`;
    }

    if (!response && /(نواقص|نفاد|اقل من الحد|تحت الحد|المخزون المنخفض|الأصناف الناقصه)/.test(command)) {
      const lowMaterials = materials.filter(item => (Number(item.stockGrams) || 0) <= (Number(item.minStockGrams) || 0));
      const lowProducts = products.filter(item => (Number(item.stockUnits) || 0) <= (Number(item.minStockUnits) || 0));
      const parts = [];
      if (lowMaterials.length) parts.push(`مواد خام ناقصة: ${lowMaterials.map(item => item.name).join('، ')}`);
      if (lowProducts.length) parts.push(`منتجات منخفضة: ${lowProducts.map(item => item.name).join('، ')}`);
      response = parts.length ? parts.join('. ') : 'لا توجد حاليًا خامات أو منتجات منخفضة عن الحد الأدنى.';
    }

    const config = (await db.getSetting('appConfig')) || {};
    const currency = config.currency || 'ج.م';
    const completed = invoices.filter(invoice => invoice.status !== 'refunded');
    if (!response && /(مبيعات|مبيعات اليوم|إجمالي المبيعات|اجرامالي المبيعات)/.test(command)) {
      const today = this.isTodayRequested(command);
      const month = this.isMonthRequested(command);
      let filtered = completed;
      let period = 'الإجمالي';
      if (today) {
        filtered = filtered.filter(invoice => this.isSameDay(new Date(invoice.date), new Date()));
        period = 'اليوم';
      } else if (month) {
        filtered = filtered.filter(invoice => this.isSameMonth(new Date(invoice.date), new Date()));
        period = 'هذا الشهر';
      }
      const total = filtered.reduce((sum, invoice) => sum + (Number(invoice.total) || 0), 0);
      response = `المبيعات ${period} هي ${this.formatNumber(total)} ${currency} من ${filtered.length} فاتورة مكتملة.`;
    }

    if (!response && /(ارباح|أرباح|الربح|صافي الربح)/.test(command)) {
      const today = this.isTodayRequested(command);
      const month = this.isMonthRequested(command);
      let filtered = completed;
      let period = 'الإجمالي';
      if (today) {
        filtered = filtered.filter(invoice => this.isSameDay(new Date(invoice.date), new Date()));
        period = 'اليوم';
      } else if (month) {
        filtered = filtered.filter(invoice => this.isSameMonth(new Date(invoice.date), new Date()));
        period = 'هذا الشهر';
      }
      const profit = filtered.reduce((sum, invoice) => sum + (Number(invoice.netProfit) || 0), 0);
      response = `صافي الربح ${period} هو ${this.formatNumber(profit)} ${currency}.`;
    }

    if (!response && /(عموله|عمولات)/.test(command)) {
      const rep = this.findBestByName(reps, command);
      if (rep) {
        const commission = completed
          .filter(invoice => Number(invoice.salesRepId) === Number(rep.id))
          .reduce((sum, invoice) => sum + Math.max(0, (Number(invoice.netProfit) || 0) * 0.20), 0);
        response = `إجمالي عمولة ${rep.name} هو ${this.formatNumber(commission)} ${currency}.`;
      } else response = 'لم أجد اسم مندوب المبيعات. قل: عمولة مندوب ويذكر اسمه.';
    }

    if (!response && /(مساعدة|تقدر تعمل ايه|ممكن تعمل ايه|اوامر|أوامر)/.test(command)) {
      response = 'أنا ميكو. أستطيع قراءة تركيبة منتج، وذكر رصيد خامة أو منتج، وعرض النواقص، وقراءة المبيعات والأرباح والعمولات. لا أستطيع تعديل أو تنفيذ أي عملية في البرنامج.';
    }

    if (!response) response = 'لم أفهم الأمر. يمكنك سؤالي عن تركيبة، رصيد، نواقص، مبيعات اليوم، أرباح الشهر، أو عمولة مندوب.';

    this.lastResponse = response;
    this.addMessage('assistant', response);
    this.speak(response);
    this.processingTranscript = false;
  },

  isTodayRequested(text) {
    return /(اليوم|نهارده|يوميه|اليومية)/.test(text);
  },

  isMonthRequested(text) {
    return /(الشهر|شهريه|الشهرية)/.test(text);
  },

  isSameDay(first, second) {
    return first.getFullYear() === second.getFullYear() && first.getMonth() === second.getMonth() && first.getDate() === second.getDate();
  },

  isSameMonth(first, second) {
    return first.getFullYear() === second.getFullYear() && first.getMonth() === second.getMonth();
  },

  formatNumber(value) {
    return Number(value || 0).toLocaleString('ar-EG', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  },

  repeatLastResponse() {
    if (!this.lastResponse) {
      const message = 'لا توجد إجابة سابقة لإعادة قراءتها.';
      this.addMessage('assistant', message);
      this.speak(message);
      return;
    }
    this.speak(this.lastResponse);
  },

  speak(text) {
    if (!('speechSynthesis' in window)) return;
    window.speechSynthesis.cancel();
    this.speaking = true;
    this.suppressMicUntil = Date.now() + 3000;
    if (this.mediaSegmentTimer) {
      window.clearInterval(this.mediaSegmentTimer);
      this.mediaSegmentTimer = null;
    }
    if (this.mediaRecorder && this.mediaRecorder.state === 'recording') {
      try { this.mediaRecorder.stop(); } catch (_) {}
    }
    this.mediaChunks = [];
    if (this.listening && this.recognition) {
      this.recognitionPausedForSpeech = true;
      try { this.recognition.stop(); } catch (_) {}
    }
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'ar-EG';
    utterance.rate = 0.92;
    utterance.pitch = 1.12;
    const voices = window.speechSynthesis.getVoices();
    const femaleVoiceNames = /(female|woman|zira|hoda|laila|layla|salma|mona|aya|mira|nadia|na(?:d|t)aly|samira)/i;
    const femaleVoice = voices.find(voice => /^(ar|en)/i.test(voice.lang) && femaleVoiceNames.test(`${voice.name} ${voice.lang}`));
    const arabicVoice = femaleVoice ||
      voices.find(voice => /^ar-sa|^ar-eg/i.test(voice.lang)) ||
      voices.find(voice => /^ar\b/i.test(voice.lang)) ||
      voices.find(voice => /arabic|egypt|hoda|laila|salma/i.test(`${voice.name} ${voice.lang}`));
    if (arabicVoice) utterance.voice = arabicVoice;
    utterance.onend = () => {
      this.speaking = false;
      this.recognitionPausedForSpeech = false;
      this.suppressMicUntil = Date.now() + 1200;
      window.setTimeout(() => {
        if (this.listening && this.microphoneStream) this.startMediaRecorder(this.microphoneStream);
        this.ensureRecognitionRunning();
      }, 1400);
    };
    utterance.onerror = () => {
      this.speaking = false;
      this.recognitionPausedForSpeech = false;
      this.suppressMicUntil = Date.now() + 1200;
      window.setTimeout(() => {
        if (this.listening && this.microphoneStream) this.startMediaRecorder(this.microphoneStream);
        this.ensureRecognitionRunning();
      }, 1400);
    };
    window.speechSynthesis.speak(utterance);
  }
};
