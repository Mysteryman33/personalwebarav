// Scroll-reveal: fade/slide elements in as they enter the viewport,
// and back out as they leave (so things "come and go" while scrolling).
(function () {
  const items = document.querySelectorAll('.reveal');

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
        } else {
          entry.target.classList.remove('in');
        }
      });
    },
    {
      threshold: 0.15,
      rootMargin: '0px 0px -10% 0px',
    }
  );

  items.forEach((el) => observer.observe(el));
})();
