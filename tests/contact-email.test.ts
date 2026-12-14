import assert from "node:assert/strict";
import test from "node:test";
import { contactEmail } from "../src/lib/contact-email.ts";

test("contact email escapes visitor values and preserves message line breaks", () => {
  const email = contactEmail({
    fullName: "<Ada> & Co.",
    email: "ada@example.test",
    subject: 'Question "one"\r\nMore',
    phone: "+374 555 123",
    details: 'Hello\r\n\rNext <script>alert("test")</script>\nThanks',
  });
  assert.equal(email.subject, '[Scentoria Privé] Contact · Question "one" More');
  assert.match(email.html, /&lt;Ada&gt; &amp; Co\./);
  assert.match(email.html, /Question &quot;one&quot; More/);
  assert.match(email.html, /Hello<br><br>Next &lt;script&gt;alert\(&quot;test&quot;\)&lt;\/script&gt;<br>Thanks/);
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.text, /Hello\n\nNext <script>alert\("test"\)<\/script>\nThanks/);
  assert.match(email.text, /Phone: \+374 555 123/);
});

test("contact email omits the optional phone field when empty", () => {
  const email = contactEmail({ fullName: "Ada", email: "ada@example.test", subject: "Hello", phone: "", details: "Message" });
  assert.doesNotMatch(email.html, /Phone/);
  assert.doesNotMatch(email.text, /Phone/);
});
