import express from "express";
import router from "@/router";
import cors, { CorsOptions } from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import requestIdMiddleware from "@/middlewares/requestId";
import errorMiddleware, { notFoundMiddleware } from "@/middlewares/errorMiddleware";

//types global
import "@/types";

const app = express();

app.set("trust proxy", true);

// Cabeçalhos de segurança. CORP "cross-origin": o front (outra origem) consome JSON e baixa XLSX via fetch.
app.use(helmet({ crossOriginResourcePolicy: { policy: "cross-origin" } }));

// Identificador da requisição (req.requestId + header X-Request-Id)
app.use(requestIdMiddleware);

// 1. CORS: só origens de rede local, a menos que CORS_ORIGINS (lista separada por vírgula) defina outras
const LOCAL_NETWORK_ORIGIN =
  /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]|10(\.\d{1,3}){3}|192\.168(\.\d{1,3}){2}|172\.(1[6-9]|2\d|3[01])(\.\d{1,3}){2})(:\d+)?$/;
const configuredOrigins = (process.env.CORS_ORIGINS ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

const corsOptions: CorsOptions = {
  origin: configuredOrigins.length > 0 ? configuredOrigins : [LOCAL_NETWORK_ORIGIN],
  credentials: true,
  allowedHeaders: ["Content-Type", "Authorization", "x-workspace-id"],
};
app.use(cors(corsOptions));

// 2. parse dos cookies + ajuste para as apis expostas com rateLimiting
app.use(cookieParser());

app.use("/api", (req, _res, next) => {
  const auth = req.headers.authorization;
  if (auth?.startsWith("Bearer ")) {
    req.cookies = req.cookies ?? {};
    req.cookies._tk = auth.slice(7);
  }
  next();
});

//3. config do express se precisar
app.use(express.json({ limit: "1mb" }));

//5. Assinaturas de rotas
app.use(router);

//6. Rota inexistente: 404 em JSON
app.use(notFoundMiddleware);

//7. Erros não tratados (JSON malformado, corpo grande, exceções): sempre depois do router
app.use(errorMiddleware);
export default app;