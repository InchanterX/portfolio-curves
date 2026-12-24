(ns metabase.curves.rest.factor-analysis
  "Authenticated IRRBB bridge to the loopback portfolio calculator."
  (:require
   [metabase.api.common :as api]
   [metabase.api.macros :as api.macros]
   [metabase.util.json :as json])
  (:import
   (java.io IOException)
   (java.net URI)
   (java.net.http HttpClient HttpRequest HttpRequest$BodyPublishers HttpResponse HttpResponse$BodyHandlers)
   (java.nio.charset StandardCharsets)
   (java.time Duration)))

(set! *warn-on-reflection* true)

(def ^:private ^HttpClient client
  (-> (HttpClient/newBuilder) (.connectTimeout (Duration/ofSeconds 3)) .build))

(def ^:private unavailable
  {:status 503 :headers {"Cache-Control" "no-store"}
   :body {:message "Сервис факторного анализа временно недоступен."}})

(api.macros/defendpoint :post "/report"
  "Run PV attribution on the demo or two uploaded snapshots. Restricted to administrators pending a dedicated IRRBB role."
  [_route-params _query-params body :- [:map {:closed true}
                                        [:mode [:enum "demo" "postgres" "metric-demo" "metric-csv"]]
                                        [:dataset {:optional true} :map]]]
  (api/check-superuser)
  (let [payload (.getBytes ^String (json/encode body) StandardCharsets/UTF_8)
        response (when (<= (alength payload) (* 4 1024 1024))
                   (try
                     (let [request (-> (HttpRequest/newBuilder (URI/create "http://127.0.0.1:8767/report"))
                                       (.timeout (Duration/ofSeconds 55))
                                       (.header "Content-Type" "application/json")
                                       (.POST (HttpRequest$BodyPublishers/ofByteArray payload))
                                       .build)
                           ^HttpResponse upstream (.send client request (HttpResponse$BodyHandlers/ofString))]
                       {:status (.statusCode upstream)
                        :headers {"Cache-Control" "no-store"}
                        :body (json/decode+kw (.body upstream))})
                     (catch IOException _ unavailable)
                     (catch InterruptedException _
                       (.interrupt (Thread/currentThread))
                       unavailable)))]
    (or response {:status 413 :headers {"Cache-Control" "no-store"}
                  :body {:message "Файл слишком большой."}})))
