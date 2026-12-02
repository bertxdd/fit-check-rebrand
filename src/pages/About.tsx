export default function About() {
  return (
    <section className="legal-page">
      <button className="back-button" onClick={() => window.history.back()} aria-label="Go back">← Back</button>
      <p className="eyebrow">ABOUT FIT CHECK</p>
      <h1 className="serif-title">About</h1>
      <div className="legal-content">
        <p>Fit Check is a personal wardrobe and outfit planning app. Upload your clothes, organize them by category, and mix & match to create looks before you get dressed.</p>
        
        <h2>Features</h2>
        <ul>
          <li><strong>Wardrobe Management</strong> — Add, categorize, and search your clothing items</li>
          <li><strong>Background Removal</strong> — Automatic cutout using local AI (runs in your browser, no uploads to external services)</li>
          <li><strong>Styling Studio</strong> — Drag items onto a mannequin to build outfits</li>
          <li><strong>Mix & Match</strong> — Shuffle for random outfit suggestions</li>
          <li><strong>Saved Fits</strong> — Save and revisit your favorite combinations</li>
          <li><strong>Private & Secure</strong> — Your data stays in your Supabase account with Row Level Security</li>
        </ul>

        <h2>Attributions</h2>
        <p>Character Mannequin Male (<a href="https://skfb.ly/6WSXP" target="_blank" rel="noopener noreferrer">skfb.ly/6WSXP</a>) by muh.nurzidan is licensed under Creative Commons Attribution 4.0 International (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener noreferrer">CC BY 4.0</a>).</p>
        
        <p>Background removal powered by <a href="https://img.ly/" target="_blank" rel="noopener noreferrer">IMG.LY</a> (<a href="https://github.com/imgly/background-removal" target="_blank" rel="noopener noreferrer">isnet_fp16</a> model).</p>

        <h2>Open Source</h2>
        <p>Fit Check is open source. View the code on <a href="https://github.com" target="_blank" rel="noopener noreferrer">GitHub</a>.</p>
      </div>
    </section>
  );
}