const API_BASE = "/api";
const POLL_INTERVAL = 10_000;

const emailAddress = document.getElementById("emailAddress");
const messageList = document.getElementById("messageList");
const messageCount = document.getElementById("messageCount");
const drawer = document.getElementById("emailDrawer");
const drawerBackdrop = document.getElementById("drawerBackdrop");
const drawerContent = document.getElementById("drawerContent");
const modal = document.getElementById("newMailboxModal");
const modalBackdrop = document.getElementById("modalBackdrop");
const toast = document.getElementById("toast");
const confirmNewBtn = document.getElementById("confirmNew");

const page = document.getElementById("page");
let readerTrigger;
let readerVersion = 0;
let messages = [];
let activeMailbox = null;
let activeMessage = null;
let toastTimer;
let pollTimer;
let inboxRequestInFlight = false;

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>'"]/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    "'": "&#39;",
    '"': "&quot;"
  }[char]));
}

function formatTimestamp(timestamp) {
  const numeric = Number(timestamp);
  if (!Number.isFinite(numeric)) return String(timestamp || "");

  const date = new Date(numeric < 1e12 ? numeric * 1000 : numeric);
  if (Number.isNaN(date.getTime())) return String(timestamp);

  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit"
  }).format(date);
}

function formatFullDate(timestamp) {
  const numeric = Number(timestamp);
  if (!Number.isFinite(numeric)) return String(timestamp || "");

  const date = new Date(numeric < 1e12 ? numeric * 1000 : numeric);
  if (Number.isNaN(date.getTime())) return String(timestamp);

  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(date);
}

function setMailboxUI(mailbox) {
  activeMailbox = mailbox || null;
  const statusText = document.getElementById("mailboxStatusText");

  document.querySelector(".inbox-live").hidden = !mailbox;
  if (mailbox) {
    emailAddress.textContent = mailbox.email;
    statusText.textContent = "";
  } else {
    emailAddress.textContent = "No active mailbox";
    statusText.textContent = "Create a mailbox to get started";
  }
}

function inboxSenderName(from) {
  const sender = String(from || "").trim();
  const name = sender.split("<", 1)[0].trim().replace(/^"(.*)"$/, "$1").trim();
  if (name && !name.includes("@")) return name;

  // Some senders provide only an address. Show just its username.
  return sender.match(/([^<>\s"@]+)@/)?.[1] || "Unknown sender";
}

function renderMessages() {
  const count = messages.length;
  messageCount.textContent = `${count} message${count === 1 ? "" : "s"}`;

  if (!count) {
    messageList.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><svg aria-hidden="true"><use href="#mail"/></svg></div>
        <strong>Your inbox is empty</strong>
        <span>${activeMailbox ? "Waiting for incoming messages…" : "Create an address to receive messages."}</span>
      </div>`;
    return;
  }

  messageList.innerHTML = messages.map((message, index) => {
    const sender = inboxSenderName(message.from);
    return `
    <button class="message-row" type="button" data-message-id="${escapeHtml(message.id)}">
      <span class="message-sender">
        <span class="avatar ${index % 2 ? "alt" : ""}" aria-hidden="true">${escapeHtml(sender.charAt(0).toUpperCase())}</span>
        <span class="sender">${escapeHtml(sender)}</span>
      </span>
      <span class="message-copy">
        <span class="subject">${escapeHtml(message.subject || "(No subject)")}</span>
        <span class="preview">${escapeHtml(message.preview || "")}</span>
      </span>
      <span class="message-meta">
        <span>${escapeHtml(formatTimestamp(message.timestamp))}</span>
        ${message.attachmentsCount ? `<span class="attachments"><svg aria-hidden="true"><use href="#clip"/></svg> ${escapeHtml(message.attachmentsCount)}</span>` : ""}
      </span>
    </button>
    `;
  }).join("");
}

async function apiFetch(path, options = {}) {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    credentials: "include",
    headers: {
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.headers || {})
    }
  });

  let data = null;
  const contentType = response.headers.get("content-type") || "";

  if (contentType.includes("application/json")) {
    data = await response.json();
  } else if (response.status !== 204) {
    data = await response.text();
  }

  if (!response.ok) {
    const error = new Error(
      typeof data === "object" && data?.error
        ? data.error
        : `Request failed (${response.status})`
    );
    error.status = response.status;
    error.data = data;
    throw error;
  }

  return data;
}

async function loadSession({ loadInbox = true, showError = true } = {}) {
  try {
    const data = await apiFetch("/session");

    if (data.active && data.mailbox) {
      setMailboxUI(data.mailbox);
      if (loadInbox) await loadInboxMessages({ showError });
    } else {
      setMailboxUI(null);
      messages = [];
      renderMessages();
    }

    return data;
  } catch (error) {
    if (!activeMailbox) setMailboxUI(null);
    console.error("Session error:", error);
    if (showError) showToast("Could not connect to TempMailer backend");
    return null;
  }
}

async function loadInboxMessages({ showError = true } = {}) {
  if (!activeMailbox || inboxRequestInFlight) return;

  inboxRequestInFlight = true;

  try {
    const data = await apiFetch("/mailbox/messages");
    messages = Array.isArray(data) ? data : [];
    renderMessages();
    return true;
  } catch (error) {
    console.error("Inbox error:", error);

    if (error.status === 404 || error.status === 401) {
      await loadSession({ loadInbox: false, showError: false });
    } else if (showError) {
      showToast("Could not load your inbox");
    }
  } finally {
    inboxRequestInFlight = false;
  }
}

async function refreshInbox() {
  if (!activeMailbox) {
    showToast("Create a mailbox first");
    return;
  }

  if (await loadInboxMessages()) showToast("Inbox refreshed");
}

async function createMailbox() {
  confirmNewBtn.disabled = true;
  confirmNewBtn.textContent = "Creating...";

  try {
    const mailbox = await apiFetch("/mailboxes", {
      method: "POST"
    });

    setMailboxUI(mailbox);
    messages = [];
    renderMessages();
    closeModal();
    showToast("New mailbox created");

    await loadInboxMessages();
  } catch (error) {
    console.error("Mailbox creation error:", error);
    showToast(error.status === 429
      ? "Too many mailboxes created. Try again later."
      : "Could not create a mailbox");
  } finally {
    confirmNewBtn.disabled = false;
    confirmNewBtn.textContent = "Create new";
  }
}

async function openMessage(id) {
  if (!activeMailbox) return;
  clearPreviews();

  const version = ++readerVersion;
  readerTrigger = id;
  drawerContent.innerHTML = `<div class="empty-state"><div class="empty-icon"><svg aria-hidden="true"><use href="#mail"/></svg></div><strong>Loading message...</strong></div>`;
  drawer.classList.add("open");
  drawerBackdrop.classList.add("open");
  drawer.setAttribute("aria-hidden", "false");
  page.inert = true;
  drawer.scrollTop = 0;
  document.getElementById("backBtn").focus();

  try {
    const message = await apiFetch(`/messages/${encodeURIComponent(id)}`);
    if (version !== readerVersion) return;
    activeMessage = message;

    const text = message.text || "";
    const html = message.html || "";
    // Contain fixed-width email templates inside the sandboxed reader.
    const readerStyles = `<style>
      body { margin: 0; overflow-wrap: anywhere; }
      body, p, td, li { font-size: max(16px, 1em); }
      img, video, table, div { max-width: 100% !important; }
      img, video { height: auto !important; }
      pre { white-space: pre-wrap; }
      @media (max-width: 640px) {
        table { width: 100% !important; table-layout: fixed; }
        body, p, td, li { font-size: 16px !important; }
      }
    </style>`;

    drawerContent.innerHTML = `
      <h2 class="drawer-subject" id="drawerSubject">${escapeHtml(message.subject || "(No subject)")}</h2>
      <dl class="meta-grid">
        <dt>From</dt><dd>${escapeHtml(message.from || "Unknown sender")}</dd>
        <dt>Date</dt><dd>${escapeHtml(formatFullDate(message.timestamp))}</dd>
      </dl>
      <div class="email-body">
        ${html ? `
          <iframe
            class="email-html-frame"
            title="Email content"
            sandbox=""
            srcdoc="${escapeHtml(html + readerStyles)}">
          </iframe>` : `<pre class="email-text">${escapeHtml(text)}</pre>`}
      </div>
      <div id="attachmentsContainer"></div>
    `;

    if (message.attachmentsCount) {
      await loadAttachments(message.id);
    }
  } catch (error) {
    if (version !== readerVersion) return;
    console.error("Message error:", error);
    drawerContent.innerHTML = `
      <div class="empty-state">
        <div class="empty-icon"><svg aria-hidden="true"><use href="#mail"/></svg></div>
        <strong>Could not load this message</strong>
        <span>${escapeHtml(error.message)}</span>
      </div>`;
  }
}

async function loadAttachments(messageId) {
  const container = document.getElementById("attachmentsContainer");
  if (!container) return;

  try {
    const attachments = await apiFetch(`/messages/${encodeURIComponent(messageId)}/attachments`);

    if (!Array.isArray(attachments) || !attachments.length) return;

    container.innerHTML = `
      <h3 class="attach-title">Attachments (${attachments.length})</h3>
      <div class="attachment-grid">
        ${attachments.map((attachment, index) => `
          <div class="attachment">
            <div class="attachment-thumb"><svg aria-hidden="true"><use href="#clip"/></svg></div>
            <div>
              <div class="attachment-name">${escapeHtml(attachment.filename)}</div>
              <div class="attachment-size">${formatBytes(attachment.size)}</div>
            </div>
            <div class="attachment-actions">
              ${previewType(attachment)?.startsWith("image/") ? `
                <button class="view-image" type="button" data-index="${index}">View image</button>` : ""}
              <button class="download-btn" type="button" data-attachment-id="${escapeHtml(attachment.id)}" aria-label="Download ${escapeHtml(attachment.filename)}"><svg aria-hidden="true"><use href="#download"/></svg></button>
            </div>
            ${previewType(attachment) === "text/plain" ? `
              <details class="attachment-preview" data-index="${index}">
                <summary>Preview text</summary>
                <div role="status"></div>
              </details>` : ""}
          </div>
        `).join("")}
      </div>
    `;
    for (const button of container.querySelectorAll(".view-image")) {
      button.addEventListener("click", () => {
        const attachment = attachments[button.dataset.index];
        document.getElementById("imageName").textContent = attachment.filename;
        imageViewer.showModal();
        updatePreview(imageViewer, messageId, attachment);
      });
    }
    for (const details of container.querySelectorAll(".attachment-preview")) {
      const attachment = attachments[details.dataset.index];
      details.addEventListener("toggle", () => updatePreview(details, messageId, attachment));
    }
  } catch (error) {
    console.error("Attachment error:", error);
    container.innerHTML = `<p class="section-subtitle">Attachments could not be loaded.</p>`;
  }
}

function formatBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value < 0) return "";
  if (value < 1024) return `${value} B`;
  if (value < 1024 * 1024) return `${(value / 1024).toFixed(1)} KB`;
  return `${(value / (1024 * 1024)).toFixed(1)} MB`;
}

function previewType({ contentType, filename }) {
  const type = (contentType || "").split(";")[0].trim().toLowerCase();
  if (/^(image\/(png|jpeg|gif|webp|avif|bmp)|text\/plain)$/.test(type)) return type;
  const extension = /\.(png|jpe?g|gif|webp|avif|bmp|txt)$/i.exec(filename)?.[1].toLowerCase();
  if (!extension) return null;
  if (extension === "txt") return "text/plain";
  return "image/" + (extension === "jpg" ? "jpeg" : extension);
}

async function fetchAttachment(messageId, attachmentId, signal) {
  const response = await fetch(
    `${API_BASE}/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { credentials: "include", signal }
  );
  if (!response.ok) throw new Error(`Attachment request failed (${response.status})`);
  return response;
}

const previewRequests = new Map();
const imageViewer = document.getElementById("imageViewer");
const imageStage = document.getElementById("imageStage");
const imageDownload = document.getElementById("imageDownload");
const zoomControls = document.getElementById("zoomControls");
let zoom = 1;

function setZoom(next) {
  const factor = next / zoom;
  const x = (imageStage.scrollLeft + imageStage.clientWidth / 2) * factor;
  const y = (imageStage.scrollTop + imageStage.clientHeight / 2) * factor;
  zoom = next;
  imageStage.style.setProperty("--zoom", zoom * 100 + "%");
  imageStage.scrollLeft = x - imageStage.clientWidth / 2;
  imageStage.scrollTop = y - imageStage.clientHeight / 2;
  document.getElementById("zoomReset").textContent = zoom * 100 + "%";
  document.getElementById("zoomOut").disabled = zoom <= 1;
  document.getElementById("zoomIn").disabled = zoom >= 4;
}

document.getElementById("zoomIn").onclick = () => setZoom(zoom + 0.5);
document.getElementById("zoomOut").onclick = () => setZoom(zoom - 0.5);
document.getElementById("zoomReset").onclick = () => setZoom(1);
document.getElementById("closeViewer").onclick = () => imageViewer.close();
imageViewer.addEventListener("close", () => {
  previewRequests.get(imageViewer)?.abort();
  imageStage.replaceChildren();
  zoomControls.hidden = true;
  if (imageDownload.hasAttribute("href")) URL.revokeObjectURL(imageDownload.href);
  imageDownload.removeAttribute("href");
  imageDownload.hidden = true;
});

function clearPreviews() {
  if (imageViewer.open) imageViewer.close();
  for (const controller of previewRequests.values()) controller.abort();
  previewRequests.clear();
  drawerContent.replaceChildren();
}

async function updatePreview(panel, messageId, attachment) {
  previewRequests.get(panel)?.abort();
  const output = panel.querySelector('[role="status"]');
  output.replaceChildren();
  if (!panel.open || !panel.isConnected) return;

  const type = previewType(attachment);
  const limit = type === "text/plain" ? 512 * 1024 : 15 * 1024 * 1024;
  const tooLarge = "This file is too large to preview. Download it to view it.";
  if (attachment.size > limit) {
    output.textContent = tooLarge;
    return;
  }
  const controller = new AbortController();
  previewRequests.set(panel, controller);
  output.textContent = panel === imageViewer ? "Loading Image..." : "Loading preview…";
  try {
    const response = await fetchAttachment(messageId, attachment.id, controller.signal);
    const blob = await response.blob();
    if (controller.signal.aborted) return;
    if (blob.size > limit) {
      output.textContent = tooLarge;
      return;
    }
    if (type === "text/plain") {
      const text = await blob.text();
      if (!controller.signal.aborted) output.textContent = text || "Empty file";
      return;
    }
    // The download endpoint returns generic binary data. Use a typed data URL
    // for the image element, which also works with the site's image policy.
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reader.onabort = reject;
      controller.signal.addEventListener("abort", () => reader.abort(), { once: true });
      reader.readAsDataURL(blob.slice(0, blob.size, type));
    });
    if (controller.signal.aborted) return;
    const image = new Image();
    image.alt = attachment.filename;
    image.src = source;
    await image.decode();
    if (controller.signal.aborted || !panel.open) return;
    imageDownload.href = URL.createObjectURL(blob);
    imageDownload.download = attachment.filename;
    imageDownload.hidden = false;
    zoomControls.hidden = false;
    output.replaceChildren(image);
    setZoom(1);
  } catch {
    if (!controller.signal.aborted) {
      output.textContent = "Preview unavailable. Try downloading the file.";
    }
  } finally {
    if (previewRequests.get(panel) === controller) previewRequests.delete(panel);
  }
}

async function downloadAttachment(messageId, attachmentId) {
  try {
    const response = await fetchAttachment(messageId, attachmentId);
    const blob = await response.blob();
    const disposition = response.headers.get("Content-Disposition") || "";
    const match = disposition.match(/filename="([^"]+)"/i);
    const filename = match?.[1] || "attachment";

    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);

    showToast("Attachment downloaded");
  } catch (error) {
    console.error("Download error:", error);
    showToast("Could not download attachment");
  }
}

async function deleteActiveMessage() {
  if (!activeMessage) return;

  try {
    await apiFetch(`/messages/${encodeURIComponent(activeMessage.id)}`, {
      method: "DELETE"
    });

    const deletedId = activeMessage.id;
    activeMessage = null;
    messages = messages.filter((message) => message.id !== deletedId);
    renderMessages();
    closeMessage();
    showToast("Message deleted");
  } catch (error) {
    console.error("Delete error:", error);
    showToast("Could not delete message");
  }
}

function closeMessage() {
  clearPreviews();
  activeMessage = null;
  readerVersion++;
  drawer.classList.remove("open");
  drawerBackdrop.classList.remove("open");
  drawer.setAttribute("aria-hidden", "true");
  page.inert = false;
  const row = Array.from(messageList.children).find(item => item.dataset.messageId === readerTrigger);
  (row || document.getElementById("refreshBtn")).focus();
}

function showToast(message) {
  clearTimeout(toastTimer);
  toast.textContent = message;
  toast.classList.add("show");
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2200);
}

function openModal() {
  document.getElementById("modalDescription").textContent = activeMailbox
    ? "This will replace your current mailbox. You will lose access to its messages."
    : "Create a temporary inbox to start receiving messages.";
  page.inert = true;
  modal.classList.add("open");
  modalBackdrop.classList.add("open");
  modal.setAttribute("aria-hidden", "false");
  document.getElementById("cancelModal").focus();
}

function closeModal() {
  modal.classList.remove("open");
  modalBackdrop.classList.remove("open");
  modal.setAttribute("aria-hidden", "true");
  page.inert = false;
  document.getElementById("newMailboxBtn").focus();
}

async function copyEmail() {
  if (!activeMailbox) {
    showToast("Create a mailbox first");
    return;
  }

  try {
    await navigator.clipboard.writeText(activeMailbox.email);
    document.getElementById("copyText").textContent = "Copied!";
    showToast("Email address copied");
    setTimeout(() => {
      document.getElementById("copyText").textContent = "Copy";
    }, 1400);
  } catch {
    showToast("Copy failed — select the address manually");
  }
}

messageList.addEventListener("click", (event) => {
  const downloadButton = event.target.closest("[data-attachment-id]");
  if (downloadButton && activeMessage) {
    downloadAttachment(activeMessage.id, downloadButton.dataset.attachmentId);
    return;
  }

  const row = event.target.closest("[data-message-id]");
  if (row) openMessage(row.dataset.messageId);
});

drawerContent.addEventListener("click", (event) => {
  const downloadButton = event.target.closest("[data-attachment-id]");
  if (downloadButton && activeMessage) {
    downloadAttachment(activeMessage.id, downloadButton.dataset.attachmentId);
  }
});

document.getElementById("copyBtn").addEventListener("click", copyEmail);
document.getElementById("refreshBtn").addEventListener("click", refreshInbox);
document.getElementById("newMailboxBtn").addEventListener("click", openModal);
document.getElementById("cancelModal").addEventListener("click", closeModal);
document.getElementById("confirmNew").addEventListener("click", createMailbox);
document.getElementById("backBtn").addEventListener("click", closeMessage);
document.getElementById("deleteBtn").addEventListener("click", deleteActiveMessage);
drawerBackdrop.addEventListener("click", closeMessage);
modalBackdrop.addEventListener("click", closeModal);

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    if (imageViewer.open) return;
    if (drawer.classList.contains("open")) closeMessage();
    if (modal.classList.contains("open")) closeModal();
  }
});

async function initialize() {
  renderMessages();
  await loadSession();

  clearInterval(pollTimer);
  pollTimer = setInterval(() => {
    if (!document.hidden && activeMailbox) {
      loadInboxMessages({ showError: false });
    }
  }, POLL_INTERVAL);
}

initialize();
