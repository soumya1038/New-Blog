const RICH_MESSAGE_TYPES = new Set(['contact', 'location', 'poll']);

const validationError = message => ({ error: message, value: null });
const boundedText = (value, { label, min = 1, max }) => {
  const text = String(value || '').trim();
  if (text.length < min || text.length > max) return validationError(`${label} must be between ${min} and ${max} characters`);
  return { error: null, value: text };
};

const validateContact = payload => {
  const name = boundedText(payload?.displayName, { label: 'Contact name', max: 120 });
  if (name.error) return name;
  const phone = String(payload?.phoneNumber || '').trim();
  if (!/^\+?[0-9 ()-]{3,32}$/.test(phone)) return validationError('Contact phone number is invalid');
  return { error: null, value: { displayName: name.value, phoneNumber: phone } };
};

const validateLocation = payload => {
  const latitude = Number(payload?.latitude);
  const longitude = Number(payload?.longitude);
  if (!Number.isFinite(latitude) || latitude < -90 || latitude > 90 || !Number.isFinite(longitude) || longitude < -180 || longitude > 180) return validationError('Location coordinates are invalid');
  const accuracyMeters = payload?.accuracyMeters == null ? null : Number(payload.accuracyMeters);
  if (accuracyMeters != null && (!Number.isFinite(accuracyMeters) || accuracyMeters < 0 || accuracyMeters > 10000)) return validationError('Location accuracy is invalid');
  const livePeriodSeconds = payload?.livePeriodSeconds == null ? null : Number(payload.livePeriodSeconds);
  if (livePeriodSeconds != null && (!Number.isInteger(livePeriodSeconds) || livePeriodSeconds < 60 || livePeriodSeconds > 86400)) return validationError('Live location duration must be between 60 and 86400 seconds');
  const label = payload?.label == null ? '' : String(payload.label).trim();
  if (label.length > 120) return validationError('Location label must be 120 characters or fewer');
  return { error: null, value: { latitude, longitude, accuracyMeters, livePeriodSeconds, label } };
};

const validatePoll = payload => {
  const question = boundedText(payload?.question, { label: 'Poll question', max: 300 });
  if (question.error) return question;
  if (!Array.isArray(payload?.options) || payload.options.length < 2 || payload.options.length > 10) return validationError('Polls require between 2 and 10 options');
  const options = [];
  for (const option of payload.options) {
    const checked = boundedText(option, { label: 'Poll option', max: 100 });
    if (checked.error) return checked;
    options.push(checked.value);
  }
  if (new Set(options.map(option => option.toLocaleLowerCase())).size !== options.length) return validationError('Poll options must be unique');
  const quiz = payload.quiz === true;
  const multipleChoice = !quiz && payload.multipleChoice === true;
  const correctOptionIndex = quiz ? Number(payload.correctOptionIndex) : null;
  if (quiz && (!Number.isInteger(correctOptionIndex) || correctOptionIndex < 0 || correctOptionIndex >= options.length)) return validationError('Quiz correct option is invalid');
  const explanation = payload?.explanation == null ? '' : String(payload.explanation).trim();
  if (explanation.length > 200) return validationError('Quiz explanation must be 200 characters or fewer');
  return { error: null, value: { question: question.value, options, anonymous: payload.anonymous !== false, multipleChoice, quiz, correctOptionIndex, explanation } };
};

const validateRichMessage = (type, payload) => {
  if (!RICH_MESSAGE_TYPES.has(type)) return validationError('Unsupported rich message type');
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return validationError('Rich message payload is required');
  if (type === 'contact') return validateContact(payload);
  if (type === 'location') return validateLocation(payload);
  return validatePoll(payload);
};

module.exports = { RICH_MESSAGE_TYPES, validateRichMessage };
