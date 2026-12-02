export default function PrivacyPolicy() {
  return (
    <section className="legal-page">
      <button className="back-button" onClick={() => window.history.back()} aria-label="Go back">← Back</button>
      <p className="eyebrow">PRIVACY POLICY</p>
      <h1 className="serif-title">Privacy Policy</h1>
      <p className="legal-date">Last updated: December 2026</p>
      <div className="legal-content">
        <h2>1. Data We Collect</h2>
        <p>We collect only the data you provide directly:</p>
        <ul>
          <li><strong>Account info</strong> — Email address and optional display name (via Supabase Auth)</li>
          <li><strong>Wardrobe items</strong> — Images, labels, and categories you upload</li>
          <li><strong>Saved fits</strong> — Outfit combinations you create and name</li>
        </ul>

        <h2>2. How Data Is Used</h2>
        <ul>
          <li>To authenticate you and associate your wardrobe with your account</li>
          <li>To store and display your uploaded images in your private wardrobe</li>
          <li>To enable the Styling Studio and Mix & Match features</li>
          <li>We do not use your data for advertising, analytics, or profiling</li>
        </ul>

        <h2>3. Storage & Processing</h2>
        <ul>
          <li>All data is stored in your Supabase project (PostgreSQL database + Storage bucket)</li>
          <li>Images are processed locally in your browser for background removal — they are not sent to external AI services</li>
          <li>Row Level Security (RLS) ensures you can only access your own data</li>
        </ul>

        <h2>4. Data Sharing</h2>
        <p>We do not share your data with third parties. Your data stays in your Supabase project.</p>

        <h2>5. Your Rights</h2>
        <ul>
          <li>Access — View all your data in the app</li>
          <li>Delete — Remove individual items, fits, or your entire account (via Supabase dashboard)</li>
          <li>Export — Supabase provides database export tools</li>
        </ul>

        <h2>6. Security</h2>
        <ul>
          <li>Authentication via Supabase Auth (industry-standard OAuth2/JWT)</li>
          <li>All API calls use HTTPS</li>
          <li>RLS policies enforced at the database level</li>
        </ul>

        <h2>7. Changes</h2>
        <p>We may update this policy. Continued use constitutes acceptance.</p>

        <h2>8. Contact</h2>
        <p>Questions? Open an issue on <a href="https://github.com" target="_blank" rel="noopener noreferrer">GitHub</a>.</p>
      </div>
    </section>
  );
}