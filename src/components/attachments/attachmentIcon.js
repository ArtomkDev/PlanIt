import { File, FileAudio, FileVideo, Image } from "phosphor-react-native";

export const getAttachmentIcon = (mimeType) => {
  const type = String(mimeType || "");
  if (type.startsWith("image/")) return Image;
  if (type.startsWith("video/")) return FileVideo;
  if (type.startsWith("audio/")) return FileAudio;
  return File;
};
