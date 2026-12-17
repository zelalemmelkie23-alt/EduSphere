<script setup>
import { computed, onMounted, ref } from "vue";
import { useRoute } from "vue-router";
import { authState, initializeAuth } from "../services/auth";

const route = useRoute();
const registered = computed(() => route.query.registered === "1");
const authenticated = computed(() => Boolean(authState.user));
const primaryPath = computed(() => authenticated.value ? "/dashboard" : registered.value ? "/apply" : "/signup");
const primaryLabel = computed(() => authenticated.value ? "Open dashboard" : registered.value ? "Apply for admission" : "Create account");
const authNotice = ref("");

onMounted(async () => {
  try {
    await initializeAuth();
  } catch (error) {
    authNotice.value = error instanceof Error ? error.message : "Unable to verify your sign-in status.";
  }
});

const features = [
  { icon: "01", title: "A clear view of every learner", description: "Keep student records, enrollment history, and progress connected throughout the school year." },
  { icon: "02", title: "Admissions made welcoming", description: "Guide families through applications and help staff review each submission with confidence." },
  { icon: "03", title: "A smoother school day", description: "Bring attendance, timetables, teaching assignments, and results into one shared workspace." },
];

const services = [
  { icon: "↗", title: "Admissions & enrollment", description: "Support families from first inquiry to a confirmed place in class." },
  { icon: "▤", title: "Academic planning", description: "Organize school years, terms, grades, sections, and subjects." },
  { icon: "✓", title: "Attendance & teaching", description: "Give educators practical tools for daily classroom coordination." },
  { icon: "◎", title: "Progress & reporting", description: "Turn academic activity into useful, timely insight for your school." },
];
</script>

<template>
  <main class="landing-page">
    <header class="landing-header">
      <nav class="landing-nav" aria-label="Main navigation">
        <RouterLink class="landing-brand" to="/" aria-label="EduSphere home">
          <span class="landing-logo" aria-hidden="true">
            <svg viewBox="0 0 32 32" fill="none">
              <path d="M5 11.5 16 5l11 6.5v13a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2v-13Z" stroke="currentColor" stroke-width="2" />
              <path d="M11 27V16h10v11M10 12h12" stroke="currentColor" stroke-width="2" stroke-linecap="round" />
            </svg>
          </span>
          <span>EduSphere</span>
        </RouterLink>
        <div class="landing-links">
          <a href="#platform">Platform</a>
          <a href="#features">Why EduSphere</a>
          <a href="#services">Services</a>
        </div>
        <div class="landing-actions">
          <RouterLink class="landing-login" to="/apply">Apply for admission</RouterLink>
          <template v-if="authenticated">
            <RouterLink class="landing-register" to="/dashboard">Open dashboard</RouterLink>
          </template>
          <template v-else-if="!registered">
            <RouterLink class="landing-login" to="/login">Log in</RouterLink>
            <RouterLink class="landing-register" to="/signup">Create account</RouterLink>
          </template>
          <RouterLink v-else class="landing-register" to="/application-status">Check application</RouterLink>
        </div>
      </nav>
    </header>

    <div v-if="registered" class="registration-notice" role="status">
      Your account request is in. A Super Admin will assign your school role. If you have not applied for admission, you can submit an application now.
      <RouterLink to="/apply">Apply for admission</RouterLink>
    </div>
    <div v-else-if="authNotice" class="registration-notice" role="alert">{{ authNotice }}</div>

    <section class="hero-section">
      <div class="hero-inner">
        <div class="hero-copy">
          <p class="hero-eyebrow"><span></span> A better way to learn and lead</p>
          <h1>Every part of school life, <em>in sync.</em></h1>
          <p class="hero-description">A thoughtful school management platform that gives educators more time for what matters most: helping every learner thrive.</p>
          <div class="hero-actions">
            <RouterLink class="button-primary" :to="primaryPath">{{ primaryLabel }} <span aria-hidden="true">→</span></RouterLink>
            <RouterLink v-if="!authenticated && !registered" class="button-secondary" to="/apply">Apply for admission</RouterLink>
            <a v-else class="button-secondary" href="#platform"><span class="play-icon" aria-hidden="true">↓</span> Explore the platform</a>
          </div>
          <div class="hero-trust">
            <div class="trust-avatars" aria-hidden="true"><span>A</span><span>M</span><span>S</span><b>+</b></div>
            <p>Made for the people<br /><strong>who make learning happen.</strong></p>
          </div>
        </div>

        <div class="hero-visual" aria-label="Students learning together in a classroom">
          <img
            src="https://images.unsplash.com/photo-1509062522246-3755977927d7?auto=format&fit=crop&w=1200&q=85"
            alt="Students collaborating in a bright classroom"
            fetchpriority="high"
          />
          <div class="visual-shade"></div>
          <div class="visual-label"><span class="visual-pulse"></span> Learning, connected</div>
          <div class="visual-card">
            <span class="visual-card-icon">✦</span>
            <div><strong>One connected campus</strong><small>Everything in its right place</small></div>
            <span class="visual-arrow">↗</span>
          </div>
          <div class="visual-spark spark-one"></div>
          <div class="visual-spark spark-two"></div>
        </div>
      </div>
      <div class="hero-orb orb-one"></div>
      <div class="hero-orb orb-two"></div>
    </section>

    <section id="platform" class="platform-section">
      <div class="section-shell platform-grid">
        <div class="section-intro">
          <p class="section-kicker">THE EDUSPHERE PLATFORM</p>
          <h2>More clarity for your team. More possibility for every student.</h2>
        </div>
        <div class="platform-copy">
          <p>EduSphere brings the everyday work of a school into one calm, connected place. From the first application to the final report, your team can spend less time chasing information and more time supporting students.</p>
          <RouterLink class="text-link" :to="primaryPath">Discover a better school day <span aria-hidden="true">→</span></RouterLink>
        </div>
      </div>
      <div class="section-shell metric-row">
        <div><strong>One</strong><span>connected workspace</span></div>
        <div><strong>Every day</strong><span>built around your school</span></div>
        <div><strong>For all</strong><span>educators and learners</span></div>
      </div>
    </section>

    <section id="features" class="features-section">
      <div class="section-shell">
        <div class="section-heading">
          <div><p class="section-kicker">A FOUNDATION FOR GREAT SCHOOLS</p><h2>Small details. A big difference.</h2></div>
          <p>Everything works better when the whole school is moving together.</p>
        </div>
        <div class="feature-grid">
          <article v-for="(feature, index) in features" :key="feature.icon" class="feature-card" :class="`feature-${index + 1}`">
            <span class="feature-icon">{{ feature.icon }}</span>
            <h3>{{ feature.title }}</h3>
            <p>{{ feature.description }}</p>
            <span class="feature-decoration" aria-hidden="true"></span>
          </article>
        </div>
      </div>
    </section>

    <section id="services" class="services-section">
      <div class="section-shell">
        <div class="services-heading">
          <p class="section-kicker">ONE PLATFORM, MANY POSSIBILITIES</p>
          <h2>Tools for the whole school journey.</h2>
          <p>Bring your essential school services together, without losing the human touch.</p>
        </div>
        <div class="service-grid">
          <article v-for="service in services" :key="service.title" class="service-card">
            <span class="service-icon" aria-hidden="true">{{ service.icon }}</span>
            <h3>{{ service.title }}</h3>
            <p>{{ service.description }}</p>
            <span class="service-arrow" aria-hidden="true">↗</span>
          </article>
        </div>
      </div>
    </section>

    <section class="closing-section">
      <div class="section-shell closing-inner">
        <div><p class="section-kicker">YOUR SCHOOL, IN A NEW LIGHT</p><h2>Make room for more meaningful learning.</h2></div>
        <RouterLink class="closing-button" :to="primaryPath">{{ primaryLabel }} <span aria-hidden="true">→</span></RouterLink>
      </div>
    </section>

    <footer class="landing-footer">
      <div class="section-shell footer-inner">
        <RouterLink class="landing-brand footer-brand" to="/"><span class="landing-logo" aria-hidden="true">E</span><span>EduSphere</span></RouterLink>
        <p>Thoughtfully connected. Focused on learning.</p>
        <div v-if="authenticated"><RouterLink to="/dashboard">Dashboard</RouterLink></div>
        <div v-else-if="!registered"><RouterLink to="/apply">Apply for admission</RouterLink><RouterLink to="/login">Log in</RouterLink><RouterLink to="/signup">Register</RouterLink></div>
        <div v-else><RouterLink to="/apply">Apply for admission</RouterLink><RouterLink to="/application-status">Check application</RouterLink></div>
      </div>
    </footer>
  </main>
</template>

<style>
.landing-page { --ink: #17243b; --muted: #6e7c91; --blue: #526bd5; --line: #e8edf3; color: var(--ink); background: #fff; font-family: 'DM Sans', 'Segoe UI', sans-serif; overflow: hidden; }
.landing-page a { text-decoration: none; }
.landing-header { position: relative; z-index: 3; background: #fff; }
.landing-nav,.section-shell { width: min(1160px, calc(100% - 48px)); margin: 0 auto; }
.landing-nav { min-height: 82px; display: flex; align-items: center; justify-content: space-between; gap: 30px; }
.landing-brand { display: inline-flex; align-items: center; gap: 10px; color: #23375a; font-family: Manrope, 'Segoe UI', sans-serif; font-size: 19px; font-weight: 800; letter-spacing: -.5px; }
.landing-logo { display: grid; width: 36px; height: 36px; place-items: center; border-radius: 11px; color: #fff; background: var(--blue); box-shadow: 0 6px 16px #526bd533; font-size: 19px; }
.landing-logo svg { width: 23px; height: 23px; }
.landing-links,.landing-actions { display: flex; align-items: center; gap: 32px; }
.landing-links a,.landing-login { color: #66748a; font-size: 13px; font-weight: 600; transition: color .18s ease; }
.landing-links a:hover,.landing-login:hover { color: var(--blue); }
.landing-actions { gap: 22px; }
.landing-register,.button-primary { display: inline-flex; align-items: center; justify-content: center; gap: 12px; border-radius: 8px; padding: 12px 19px; color: #fff; background: var(--blue); box-shadow: 0 7px 17px #526bd52b; font-size: 12px; font-weight: 700; transition: transform .18s ease, box-shadow .18s ease; }
.landing-register:hover,.button-primary:hover { transform: translateY(-2px); box-shadow: 0 10px 22px #526bd544; }
.registration-notice { position: relative; z-index: 2; padding: 13px 22px; color: #246548; background: #eaf7f0; font-size: 13px; text-align: center; }
.hero-section { position: relative; min-height: 560px; padding: 62px 0 78px; background: linear-gradient(112deg,#f5f8ff 0%,#f6f8fc 48%,#edf2fb 100%); }
.hero-inner { position: relative; z-index: 1; display: grid; width: min(1160px, calc(100% - 48px)); min-height: 430px; margin: 0 auto; grid-template-columns: .94fr 1.06fr; align-items: center; gap: 64px; }
.hero-copy { max-width: 500px; padding: 0 0 8px 8px; }
.hero-eyebrow,.section-kicker { color: #6277cf; font-size: 10px; font-weight: 800; letter-spacing: 1.55px; }
.hero-eyebrow { display: flex; align-items: center; gap: 9px; margin: 0 0 21px; }
.hero-eyebrow span { width: 7px; height: 7px; border-radius: 50%; background: #54b894; box-shadow: 0 0 0 4px #54b89420; }
.hero-copy h1,.section-intro h2,.section-heading h2,.services-heading h2,.closing-inner h2 { margin: 0; font-family: Manrope, 'Segoe UI', sans-serif; font-weight: 800; letter-spacing: -1.6px; }
.hero-copy h1 { max-width: 520px; font-size: clamp(40px, 5vw, 61px); line-height: 1.08; }
.hero-copy h1 em { color: var(--blue); font-style: normal; }
.hero-description { max-width: 450px; margin: 21px 0 29px; color: #748198; font-size: 15px; line-height: 1.75; }
.hero-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 22px; }
.button-primary { min-height: 48px; padding: 0 22px; font-size: 13px; }
.button-primary span { font-size: 17px; }
.button-secondary { display: inline-flex; align-items: center; gap: 9px; color: #45536b; font-size: 12px; font-weight: 700; }
.play-icon { display: grid; width: 27px; height: 27px; place-items: center; border: 1px solid #dfe5ed; border-radius: 50%; color: #526bd5; background: #fff; }
.hero-trust { display: flex; align-items: center; gap: 12px; margin-top: 37px; }
.trust-avatars { display: flex; align-items: center; padding-left: 2px; }
.trust-avatars span,.trust-avatars b { display: grid; width: 28px; height: 28px; place-items: center; margin-left: -4px; border: 2px solid #f4f7fc; border-radius: 50%; color: #fff; background: #d29170; font-size: 9px; font-weight: 700; }
.trust-avatars span:nth-child(2) { background: #697dbd; }.trust-avatars span:nth-child(3) { background: #58a58c; }.trust-avatars b { color: #5569c1; background: #e3e9ff; }
.hero-trust p { margin: 0; color: #8792a3; font-size: 10px; line-height: 1.5; }.hero-trust strong { color: #59667d; font-weight: 700; }
.hero-visual { position: relative; min-height: 408px; overflow: visible; border-radius: 16px 70px 16px 16px; background: #dce5ef; box-shadow: 0 26px 56px #26365020; }
.hero-visual::before { position: absolute; z-index: -1; top: -19px; right: -17px; width: 130px; height: 130px; border: 1px solid #8094db55; border-radius: 50%; content: ""; }
.hero-visual img { display: block; width: 100%; height: 408px; border-radius: inherit; object-fit: cover; object-position: center; }
.visual-shade { position: absolute; inset: 0; border-radius: inherit; background: linear-gradient(180deg,#17243b00 40%,#17243b70 100%); }
.visual-label { position: absolute; top: 20px; left: 20px; display: inline-flex; align-items: center; gap: 8px; padding: 9px 13px; border: 1px solid #ffffff99; border-radius: 22px; color: #fff; background: #17243b42; backdrop-filter: blur(8px); font-size: 10px; font-weight: 650; }
.visual-pulse { width: 7px; height: 7px; border-radius: 50%; background: #7de1ba; box-shadow: 0 0 0 4px #7de1ba2b; }
.visual-card { position: absolute; right: -25px; bottom: 25px; display: flex; align-items: center; gap: 12px; min-width: 255px; padding: 14px; border: 1px solid #ffffffa6; border-radius: 11px; background: #fff; box-shadow: 0 15px 32px #1f2c4321; }
.visual-card-icon { display: grid; width: 36px; height: 36px; place-items: center; border-radius: 10px; color: #526bd5; background: #eff2ff; font-size: 18px; }
.visual-card div { display: grid; gap: 4px; }.visual-card strong { color: #26344c; font-size: 11px; }.visual-card small { color: #8792a3; font-size: 9px; }.visual-arrow { margin-left: auto; color: #8792a3; }
.visual-spark { position: absolute; width: 12px; height: 12px; border: 2px solid #fff; border-radius: 50%; background: #e4bb64; box-shadow: 0 0 0 4px #e4bb6433; }.spark-one { top: 28%; right: 12%; }.spark-two { bottom: 31%; left: -10px; width: 8px; height: 8px; background: #70bea3; }
.hero-orb { position: absolute; border-radius: 50%; pointer-events: none; }.orb-one { top: 44px; left: -85px; width: 185px; height: 185px; background: #dfe8ff70; }.orb-two { right: 45%; bottom: -96px; width: 210px; height: 210px; background: #e5eee966; }
.platform-section { padding: 89px 0 53px; }
.platform-grid { display: grid; grid-template-columns: 1fr .8fr; gap: 90px; align-items: end; }
.section-intro h2 { max-width: 550px; margin-top: 14px; color: #1d2b43; font-size: clamp(28px, 3.5vw, 40px); line-height: 1.22; }
.platform-copy p { margin: 0 0 17px; color: #778398; font-size: 13px; line-height: 1.8; }
.text-link { color: #4e64c3; font-size: 12px; font-weight: 750; }.text-link span { padding-left: 5px; }
.metric-row { display: grid; margin-top: 57px; padding-top: 27px; border-top: 1px solid var(--line); grid-template-columns: repeat(3,1fr); }
.metric-row div { display: grid; gap: 5px; padding-left: 23px; border-left: 1px solid var(--line); }.metric-row div:first-child { padding-left: 0; border-left: 0; }
.metric-row strong { color: #263654; font-family: Manrope, sans-serif; font-size: 20px; font-weight: 800; }.metric-row span { color: #8892a3; font-size: 11px; }
.features-section { padding: 82px 0 91px; background: #f7f8fb; }
.section-heading { display: flex; align-items: end; justify-content: space-between; gap: 30px; margin-bottom: 33px; }.section-heading h2,.services-heading h2 { margin-top: 12px; color: #1d2b43; font-size: clamp(28px, 3.5vw, 38px); }.section-heading > p { max-width: 290px; margin: 0 0 4px; color: #8590a1; font-size: 12px; line-height: 1.7; }
.feature-grid { display: grid; gap: 18px; grid-template-columns: repeat(3,1fr); }
.feature-card { position: relative; min-height: 228px; padding: 25px 23px; overflow: hidden; border: 1px solid #e8ebf2; border-radius: 12px; background: #fff; }
.feature-icon { display: grid; width: 42px; height: 42px; place-items: center; border-radius: 12px; color: #526bd5; background: #eef1ff; font-family: Manrope,sans-serif; font-size: 11px; font-weight: 800; }
.feature-2 .feature-icon { color: #329679; background: #eaf7f2; }.feature-3 .feature-icon { color: #b58634; background: #fcf4e3; }
.feature-card h3,.service-card h3 { margin: 22px 0 8px; color: #27354c; font-family: Manrope,sans-serif; font-size: 15px; font-weight: 750; letter-spacing: -.25px; }.feature-card p,.service-card p { position: relative; z-index: 1; max-width: 310px; margin: 0; color: #828da0; font-size: 11px; line-height: 1.75; }
.feature-decoration { position: absolute; right: -23px; bottom: -46px; width: 115px; height: 115px; border: 1px solid #526bd511; border-radius: 50%; }.feature-decoration::after { position: absolute; inset: 15px; border: 1px solid #526bd511; border-radius: 50%; content: ""; }
.services-section { padding: 88px 0 99px; }.services-heading { max-width: 610px; margin: 0 auto 37px; text-align: center; }.services-heading h2 { margin: 12px 0; }.services-heading > p:last-child { color: #8490a2; font-size: 12px; }
.service-grid { display: grid; gap: 15px; grid-template-columns: repeat(4,1fr); }.service-card { position: relative; min-height: 191px; padding: 22px 19px; border: 1px solid var(--line); border-radius: 11px; background: #fff; transition: transform .18s ease, box-shadow .18s ease; }.service-card:hover { transform: translateY(-4px); box-shadow: 0 14px 30px #1f2d4510; }
.service-icon { display: grid; width: 38px; height: 38px; place-items: center; border-radius: 10px; color: #526bd5; background: #eef1ff; font-size: 18px; }.service-card:nth-child(2) .service-icon { color: #299477; background: #eaf7f2; }.service-card:nth-child(3) .service-icon { color: #bd8c3d; background: #fcf4e5; }.service-card:nth-child(4) .service-icon { color: #8a67bb; background: #f4effb; }
.service-card h3 { margin: 18px 0 7px; font-size: 13px; }.service-card p { font-size: 10px; }.service-arrow { position: absolute; top: 24px; right: 20px; color: #a4adbb; font-size: 14px; }
.closing-section { padding: 41px 0; color: #fff; background: #1b2b48; }.closing-inner { display: flex; align-items: center; justify-content: space-between; gap: 30px; }.closing-inner .section-kicker { color: #9cadf3; }.closing-inner h2 { max-width: 570px; margin-top: 10px; font-size: clamp(23px,3vw,32px); line-height: 1.25; }.closing-button { display: inline-flex; flex: 0 0 auto; align-items: center; gap: 15px; padding: 14px 19px; border-radius: 8px; color: #233253; background: #fff; font-size: 12px; font-weight: 750; }.closing-button span { color: #526bd5; font-size: 16px; }
.landing-footer { padding: 22px 0; border-bottom: 4px solid #526bd5; }.footer-inner { display: flex; align-items: center; justify-content: space-between; gap: 20px; }.footer-brand { font-size: 15px; }.footer-brand .landing-logo { width: 30px; height: 30px; font-size: 16px; }.footer-inner p,.footer-inner div a { margin: 0; color: #8a94a5; font-size: 10px; }.footer-inner div { display: flex; gap: 18px; }.footer-inner div a:hover { color: #526bd5; }
@media (max-width: 900px) { .hero-inner { gap: 35px; }.hero-visual,.hero-visual img { min-height: 350px; height: 350px; }.platform-grid { gap: 45px; }.service-grid { grid-template-columns: repeat(2,1fr); } }
@media (max-width: 680px) { .landing-nav,.section-shell,.hero-inner { width: min(100% - 36px, 540px); }.landing-nav { min-height: 72px; }.landing-links { display: none; }.landing-actions { gap: 14px; }.landing-register { padding: 10px 12px; font-size: 10px; }.landing-login { font-size: 11px; }.hero-section { padding: 43px 0 58px; }.hero-inner { grid-template-columns: 1fr; gap: 38px; }.hero-copy { padding: 0; }.hero-copy h1 { max-width: 490px; font-size: clamp(39px, 11vw, 55px); }.hero-description { font-size: 13px; }.hero-trust { margin-top: 27px; }.hero-visual,.hero-visual img { height: 300px; min-height: 300px; }.hero-visual { border-top-right-radius: 53px; }.visual-card { right: 12px; bottom: 15px; min-width: 230px; }.platform-section,.features-section,.services-section { padding: 63px 0; }.platform-grid { grid-template-columns: 1fr; gap: 18px; }.section-intro h2 { font-size: 30px; }.metric-row { margin-top: 35px; padding-top: 22px; }.metric-row div { padding-left: 11px; }.metric-row strong { font-size: 15px; }.metric-row span { font-size: 9px; }.section-heading { align-items: start; flex-direction: column; gap: 12px; }.section-heading h2,.services-heading h2 { font-size: 29px; }.feature-grid { grid-template-columns: 1fr; gap: 12px; }.feature-card { min-height: 194px; }.services-heading { text-align: left; }.service-grid { grid-template-columns: 1fr 1fr; gap: 10px; }.service-card { min-height: 200px; padding: 17px 13px; }.service-card h3 { font-size: 12px; }.closing-inner { align-items: start; flex-direction: column; }.closing-inner h2 { font-size: 27px; }.footer-inner { align-items: start; flex-wrap: wrap; }.footer-inner p { order: 3; width: 100%; } }
@media (max-width: 390px) { .landing-nav,.section-shell,.hero-inner { width: calc(100% - 28px); }.landing-brand { font-size: 16px; }.landing-actions { gap: 10px; }.landing-register { padding: 9px; }.service-grid { grid-template-columns: 1fr; }.service-card { min-height: 173px; } }
</style>
