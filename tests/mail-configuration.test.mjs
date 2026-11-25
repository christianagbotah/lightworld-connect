import test from 'node:test';
import assert from 'node:assert/strict';
import { mailConnectionPolicy } from '../src/lib/mail-configuration.ts';

const real = {
  SMTP_ENABLED: 'yes', SMTP_HOST: 'smtp.provider.example', SMTP_PORT: '587',
  SMTP_FROM: 'Lightworld Connect <no-reply@lightworldtech.com>',
  SMTP_USERNAME: 'api-account', SMTP_PASSWORD: 'restricted-token',
  APP_ORIGIN: 'https://lightworldconnect.lightworldtech.com',
};
const lab = {
  SMTP_ENABLED: 'yes', SMTP_HOST: '127.0.0.1', SMTP_PORT: '1025',
  SMTP_FROM: 'Lightworld Connect <no-reply@lightworld-connect.example.invalid>',
  SMTP_ALLOW_INSECURE_LOOPBACK: 'yes', APP_ORIGIN: 'http://127.0.0.1:3100',
};

test('authenticated HTTPS SMTP is config-eligible for independent delivery verification', () => {
  assert.deepEqual(mailConnectionPolicy(real), {
    host:'smtp.provider.example',port:587,secure:false,
    insecureLab:false,origin:'https://lightworldconnect.lightworldtech.com',
  });
  assert.deepEqual(mailConnectionPolicy({...real, SMTP_PORT:'465'}),{
    host:'smtp.provider.example',port:465,secure:true,
    insecureLab:false,origin:'https://lightworldconnect.lightworldtech.com',
  });
});

test('CI Mailpit is allowed only for explicitly configured isolated loopback', () => {
  assert.deepEqual(mailConnectionPolicy(lab),{
    host:'127.0.0.1',port:1025,secure:false,insecureLab:true,origin:'http://127.0.0.1:3100',
  });
  assert.equal(mailConnectionPolicy({...lab,SMTP_ALLOW_INSECURE_LOOPBACK:'no'}),null);
  assert.equal(mailConnectionPolicy({...lab,APP_ORIGIN:'https://lightworldconnect.lightworldtech.com'}),null);
  assert.equal(mailConnectionPolicy({...lab,SMTP_HOST:'smtp.provider.example'}),null);
});

test('unsafe credentials, senders, ports, origins and disabled mail always fail closed', () => {
  for (const values of [
    {SMTP_ENABLED:'no'}, {SMTP_USERNAME:''}, {SMTP_PASSWORD:''},
    {SMTP_USERNAME:undefined}, {SMTP_PASSWORD:undefined},
    {SMTP_PORT:'0'}, {SMTP_PORT:'65536'}, {SMTP_PORT:'587.5'}, {SMTP_PORT:'abc'},
    {SMTP_HOST:'smtp.provider.example:587'}, {SMTP_HOST:'http://smtp.provider.example'},
    {SMTP_FROM:'sender@example.com\r\nBcc:evil@example.com'},
    {SMTP_FROM:'Not an email address'}, {SMTP_FROM:'Display <not-an-email>'},
    {APP_ORIGIN:'http://lightworldconnect.lightworldtech.com'},
    {APP_ORIGIN:'https://user:pass@lightworldconnect.lightworldtech.com'},
    {APP_ORIGIN:'https://lightworldconnect.lightworldtech.com/not-root'},
    {APP_ORIGIN:'https://lightworldconnect.lightworldtech.com/#token'},
  ]) assert.equal(mailConnectionPolicy({...real,...values}),null,JSON.stringify(Object.keys(values)));
});

test('never accidentally fall back to a live SMTP transport when no config is provided', () => {
  assert.equal(mailConnectionPolicy({}),null);
  assert.equal(mailConnectionPolicy({SMTP_ENABLED:'yes'}),null);
});
