(ns metabase.api-routes.portfolio-proxy
  "Forward only the IRRBB operations supported by the calculation gateway."
  (:require
   [clj-http.client :as http]
   [clojure.string :as str])
  (:import
   (java.io InputStream)
   (java.net SocketTimeoutException)))

(set! *warn-on-reflection* true)

(def ^:private gateway "https://95.31.6.128:61945")
(def ^:private origin "https://curves-dev.faberge-eggs.ru")

(defn- read-path? [path]
  (or (#{"/dashboard/runs" "/dashboard/deals" "/dashboard/table" "/dashboard/deal_tracer.csv"} path)
      (re-matches #"/v1/runs/[a-zA-Z0-9-]+/(summary|details|export)" path)))

(defn- failure [status message]
  {:status status :body {:message message}})

(defn- relay [{:keys [request-method path-info query-string]} opts]
  (try
    (let [response (http/request
                    (merge {:method             request-method
                            :url                (str gateway path-info (when (seq query-string) (str "?" query-string)))
                            :as                 :stream
                            :redirect-strategy  :none
                            :throw-exceptions   false
                            :connection-timeout 3000
                            :socket-timeout     60000}
                           opts))
          {:keys [status headers body]} response]
      (if (or (<= 300 status 399) (>= status 500))
        (do
          (when body (.close ^InputStream body))
          (failure 502 "Portfolio gateway unavailable"))
        {:status  status
         :headers (into {"Cache-Control" "no-store"}
                        (for [k ["Content-Type" "Content-Disposition" "ETag"]
                              :let [v (get headers k)]
                              :when v]
                          [k v]))
         :body    body}))
    (catch SocketTimeoutException _
      (failure 504 "Portfolio gateway timed out"))
    (catch Exception _
      (failure 502 "Portfolio gateway unavailable"))))

(defn handle
  "Handle a request after the /api/portfolio prefix and Metabase authentication."
  [enabled? {:keys [request-method path-info headers body] :as request}]
  (cond
    (not enabled?)
    (failure 404 "Portfolio proxy disabled")

    (and (= :get request-method) (read-path? path-info))
    (relay request {})

    (not (and (= :post request-method)
              (#{"/dashboard/generate" "/api/v1/calculations/import-csv"} path-info)))
    (failure 404 "Unknown portfolio operation")

    (not= origin (get headers "origin"))
    (failure 403 "Invalid origin")

    (= path-info "/dashboard/generate")
    ;; Ring has already decoded application/json into a map.
    (if (map? body)
      (relay request {:headers {"Origin" origin} :content-type :json :form-params body})
      (failure 400 "Expected a JSON object"))

    :else
    (let [mime (get headers "content-type" "")
          size (some-> (get headers "content-length") parse-long)]
      (cond
        (not (and (instance? InputStream body) (str/starts-with? mime "multipart/form-data;")))
        (failure 415 "Expected multipart form data")

        (not (and size (<= 1 size (+ (* 25 1024 1024) 65536))))
        (failure 413 "Missing or invalid upload size")

        :else
        (relay request {:headers {"Origin" origin "Content-Type" mime} :length size :body body})))))
