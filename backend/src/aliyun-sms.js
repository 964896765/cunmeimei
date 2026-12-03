'use strict';
const endpoint = 'dysmsapi.aliyuncs.com';
const signature = '东莞市石排青方睐软件中心';
const template = 'SMS_512583575';
const runtime = { autoretry: false, maxAttempts: 1, connectTimeout: 2500, readTimeout: 5500 };
const credentialsValid = (id, secret) => /^[A-Za-z0-9]{16,128}$/.test(id || '') && /^[A-Za-z0-9]{16,128}$/.test(secret || '');

function smsConfiguration(env) {
  return {
    signName: env.ALIBABA_CLOUD_SMS_SIGN_NAME || signature,
    templateCode: env.ALIBABA_CLOUD_SMS_TEMPLATE_CODE || template,
    endpoint: env.ALIBABA_CLOUD_SMS_ENDPOINT || endpoint,
  };
}

function fromEnvironment(env = process.env) {
  if (env.SMS_AUTH_ENABLED !== 'true') return {};
  if (env.NODE_ENV !== 'production') throw Error('Real Alibaba Cloud SMS requires the production environment');
  const accessKeyId = env.ALIBABA_CLOUD_ACCESS_KEY_ID?.trim();
  const accessKeySecret = env.ALIBABA_CLOUD_ACCESS_KEY_SECRET?.trim();
  const pepper = env.SMS_CODE_PEPPER || '';
  const config = smsConfiguration(env);
  if (!credentialsValid(accessKeyId, accessKeySecret) || Buffer.from(pepper,'base64').length !== 32
    || config.endpoint !== endpoint || config.signName !== signature || config.templateCode !== template) {
    throw Error('SMS_AUTH_ENABLED needs valid server-side Alibaba Cloud SMS configuration');
  }
  const sdk = require('@alicloud/dysmsapi20170525');
  const client = new sdk.default({
    accessKeyId, accessKeySecret, endpoint, protocol: 'HTTPS', retryOptions: { retryable: false },
  });
  const budget = require('./sms-limits').budgets(env);
  const report = event => console.info(JSON.stringify({ event: 'aliyun_sms_send', ...event }));
  return { pepper, budget, allowAccountPhone: false, send: makeSender(client, sdk.SendSmsRequest, config, report) };
}

function makeSender(client, SendSmsRequest, { signName, templateCode }, report = () => {}) {
  return async ({ phone, code, id }) => {
    let response, state, httpStatus;
    try {
      const result = await client.sendSmsWithOptions(new SendSmsRequest({
        phoneNumbers: phone, signName, templateCode, templateParam: JSON.stringify({ code }), outId: id,
      }), runtime);
      response = result?.body;
      httpStatus = Number(result?.statusCode);
      state = response?.code === 'OK' ? 'sent' : response?.code ? 'failed' : 'unknown';
    } catch (error) {
      // A network failure or 5xx may follow acceptance. Never repeat the paid API call here.
      httpStatus = Number(error?.statusCode);
      state = httpStatus >= 400 && httpStatus < 500 ? 'failed' : 'unknown';
      response = {code:error?.code, requestId:error?.data?.RequestId};
    }
    // Leave provider correlation IDs for ECS acceptance without copying the provider message or request.
    report({
      state,
      ...(Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus <= 599 ? {httpStatus} : {}),
      ...(/^(?:OK|[A-Za-z][A-Za-z0-9_.-]{2,79})$/.test(response?.code || '') ? {providerCode:response.code} : {}),
      ...(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(response?.requestId || '') ? {requestId:response.requestId} : {}),
      ...(/^[0-9]{1,30}\^[0-9]{1,30}$/.test(response?.bizId || '') && state === 'sent' ? {bizId:response.bizId} : {}),
    });
    return state;
  };
}

module.exports = { fromEnvironment, makeSender, credentialsValid, smsConfiguration, endpoint, signature, template };
