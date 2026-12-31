// Public settings for the ARRIDA website. These keys are safe to publish:
// the Supabase key is the "anon" key, limited by the database's row rules,
// and the Paystack key is a public key.
// NOTE: the Paystack key below is a TEST key. Real payments need the
// college's live public key (pk_live_...) here and the live secret key in
// the Supabase function settings.
window.ARRIDA = {
  SUPABASE_URL: 'https://adhbsmbmeigfcieofrkq.supabase.co',
  SUPABASE_ANON_KEY: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImFkaGJzbWJtZWlnZmNpZW9mcmtxIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjU2ODc1ODcsImV4cCI6MjA4MTI2MzU4N30.wpOMUUJ2PcEJbuHHFbG-gUjVoxttnxA5UxZJttChJ1s',
  PAYSTACK_PUBLIC_KEY: 'pk_test_707893977704d4aa7c41cee7fa41bfc51b412335',
  APPLICATION_FEE_NAIRA: 7500
};
