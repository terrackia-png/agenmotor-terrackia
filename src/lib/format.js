import { formatDistanceToNow, format } from "date-fns";
import { es } from "date-fns/locale";

export const timeAgo = (date) =>
  date ? formatDistanceToNow(new Date(date), { addSuffix: true, locale: es }) : "—";

export const formatDate = (date) =>
  date ? format(new Date(date), "dd/MM/yyyy HH:mm", { locale: es }) : "—";