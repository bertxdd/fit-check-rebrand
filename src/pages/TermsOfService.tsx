export default function TermsOfService() {
  return (
    <section className="legal-page">
      <button className="back-button" onClick={() => window.history.back()} aria-label="Go back">← Back</button>
      <p className="eyebrow">TERMS OF SERVICE</p>
      <h1 className="serif-title">Terms of Service</h1>
      <p className="legal-date">Last updated: December 2026</p>
      <div className="legal-content">
        <h2>1. Acceptance</h2>
        <p>By using Fit Check, you agree to these terms. If you disagree, do not use the app.</p>

        <h2>2. Account</h2>
        <ul>
          <li>You must provide a valid email and create a secure password</li>
          <li>You are responsible for keeping your credentials confidential</li>
          <li>One account per person; no automated account creation</li>
        </ul>

        <h2>3. Your Content</h2>
        <ul>
          <li>You retain ownership of your uploaded images and data</li>
          <li>You grant us a license to store, process, and display your content solely to provide the service</li>
          <li>You confirm you have rights to all uploaded content</li>
          <li>No illegal, harmful, or infringing content</li>
        </ul>

        <h2>4. Background Removal</h2>
        <p>Background removal runs locally in your browser using the <code>@imgly/background-removal</code> library (isnet_fp16 model). Your images are not uploaded to external AI services for processing.</p>

        <h2>5. Service Availability</h2>
        <ul>
          <li>Provided "as is" without warranties</li>
          <li>We may modify or discontinue features</li>
          <li>Supabase free tier limits apply (500 MB database, 1 GB storage)</li>
        </ul>

        <h2>6. Prohibited Uses</h2>
        <ul>
          <li>Reverse engineering or extracting source code</li>
          <li>Automated scraping or bulk operations</li>
          <li>Attempting to access other users' data</li>
          <li>Any illegal activity</li>
        </ul>

        <h2>7. Termination</h2>
        <p>We may suspend or terminate access for violations. You may delete your account anytime via Supabase Auth.</p>

        <h2>8. Limitation of Liability</h2>
        <p>To the maximum extent permitted by law, Fit Check is not liable for indirect, incidental, or consequential damages, data loss, or service interruptions.</p>

        <h2>9. Governing Law</h2>
        <p>These terms are governed by the laws of your jurisdiction.</p>

        <h2>10. Changes</h2>
        <p>We may update these terms. Continued use constitutes acceptance.</p>

        <h2>11. Contact</h2>
        <p>Questions? Open an issue on <a href="https://github.com" target="_blank" rel="noopener noreferrer">GitHub</a>.</p>
      </div>
    </section>
  );
}