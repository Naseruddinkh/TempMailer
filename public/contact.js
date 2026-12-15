const form = document.getElementById("contactForm");
const feedback = document.getElementById("contactStatus");
const submit = form.querySelector("button");

form.addEventListener("submit", async event => {
  event.preventDefault();
  if (submit.disabled) return;
  const body = JSON.stringify(Object.fromEntries(new FormData(form)));
  submit.disabled = true;
  feedback.textContent = "Sending your message…";
  try {
    const response = await fetch(form.action, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body
    });
    const data = await response.json();
    if (response.status !== 201 || !data.id) {
      feedback.textContent = data.error || "We couldn't save your message. Please try again later.";
      return;
    }
    if (body === JSON.stringify(Object.fromEntries(new FormData(form)))) form.reset();
    feedback.textContent = "Message received. Keep this reference for follow-up: " + data.id;
  } catch {
    feedback.textContent = "We couldn't confirm delivery. Check your connection and try again.";
  } finally {
    submit.disabled = false;
  }
});
