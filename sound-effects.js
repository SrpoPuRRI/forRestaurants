import { SUPABASE_URL } from "./supabase-config.js";

const bucketUrl = `${SUPABASE_URL}/storage/v1/object/public/app-sounds`;

function playSound(filename) {
  if (typeof Audio === "undefined") return Promise.resolve(false);
  const audio = new Audio(`${bucketUrl}/${filename}`);
  audio.preload = "auto";
  audio.volume = 0.78;
  return audio.play().then(() => true).catch(() => false);
}

export const playBnwNotificationSound = () => playSound("bw-notificacion.wav");
export const playBnwOrderPaidSound = () => playSound("bw-pago-completado.wav");

window.playBnwNotificationSound = playBnwNotificationSound;
window.playBnwOrderPaidSound = playBnwOrderPaidSound;
