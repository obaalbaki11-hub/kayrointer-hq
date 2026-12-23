/* Product capabilities shared by planning, generation, editing and review. */
export const PRODUCT_CAPABILITIES = `
## Current product capabilities (authoritative)
- Published websites execute no generated JavaScript. Use native links, HTML and CSS for working website
  interactions. Mobile navigation must use native details/summary or always-visible links, never a menu that
  depends on generated JavaScript. Client-side app and agent previews may run scripts in a sandbox only;
  they have no backend, persistent business data or external integrations.
- A website contact link uses href="#kb-contact" to open Kayro's trusted enquiry form. That form accepts
  name, email, optional phone and a free-text message. It cannot prefill or pass a chosen product, service,
  date or other context; it cannot add custom fields, book a calendar, process payments or send through a
  third-party integration. A visitor may describe those details in the message; this is only an enquiry.
- No photo or image sourcing is available. Do not plan or generate photos, external image URLs or base64
  images. Build a deliberate visual direction using CSS, typography and text materials instead.
- The Test assistant panel in the builder can answer using the project context. It has no external tools or
  connections. A generated AI agent console is a configuration preview, not a connected chatbot.
- Do not claim that an unconnected action, booking, payment, live metric, authentication, data persistence or
  integration is working. A feature that requires a missing capability must be called integration_required;
  identify the dependency honestly instead of inventing a workaround or pretending it is already built.
`;
