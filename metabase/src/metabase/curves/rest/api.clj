(ns metabase.curves.rest.api
  "/api/v1/curves endpoints."
  (:require
   [metabase.api.common :as api]
   [metabase.api.macros :as api.macros]
   [metabase.api.routes.common :as routes.common]
   [metabase.curves.core :as curves.core]
   [metabase.curves.parquet :as curves.parquet]
   [metabase.curves.settings :as curves.settings]
   [metabase.util.i18n :refer [tru]]
   [metabase.util.malli.registry :as mr])
  (:import
   (java.io ByteArrayInputStream)
   (java.time LocalDate)
   (java.time.format DateTimeParseException)))

(set! *warn-on-reflection* true)

(def ^:private response-forbidden
  "Same body as [[metabase.api.response/response-forbidden]], which is internal to the `api` module."
  {:status 403, :body "Forbidden"})

(mr/def ::parquet-download-response
  [:map {:closed true}
   [:status [:enum 200]]
   [:headers [:map
               ["Content-Type" [:enum "application/octet-stream"]]
               ["Content-Disposition" :string]]]
   [:body :any]])

(defn- enforce-curves-api-key
  "Reject requests whose X-Metabase-Apikey header does not match the configured [[curves.settings/curves-api-key]].
  Fails closed while the key is unset."
  [handler]
  (fn [{:keys [static-metabase-api-key], :as request} respond raise]
    (if (and (seq (curves.settings/curves-api-key))
             (= (curves.settings/curves-api-key) static-metabase-api-key))
      (handler request respond raise)
      (respond response-forbidden))))

(def +curves-api-key
  "Middleware wrapping `routes` so they may only be accessed with a valid curves API key."
  (routes.common/wrap-middleware-for-open-api-spec-generation enforce-curves-api-key))

(defn- parse-snapshot-date
  ^LocalDate [snapshot-date]
  (when snapshot-date
    (try
      (LocalDate/parse snapshot-date)
      (catch DateTimeParseException _
        (api/check-400 false (tru "snapshot_date must be a valid date in YYYY-MM-DD format."))))))

(defn market-handler
  "Serve the portfolio chart through the authenticated Metabase session."
  [{:keys [request-method path-info query-params]} respond _raise]
  (cond
    (not (#{"" "/"} path-info)) (respond {:status 404})
    (not= :get request-method) (respond {:status 405 :headers {"Allow" "GET"}})
    :else
    (let [date (api/check-400 (parse-snapshot-date (get query-params "date"))
                              (tru "A market date is required."))]
      (respond {:status 200
                :headers {"Cache-Control" "no-store"}
                :body (curves.core/market-curves date)}))))

;; `snapshot_date` is snake_case because the external contract mandates it; TODO add an inline-ignore budget entry
;; via `./bin/mage kondo-ratchets`.
#_{:clj-kondo/ignore [:metabase/validate-defendpoint-query-params-use-kebab-case]}
(api.macros/defendpoint :get "/" :- ::parquet-download-response
  "Download the curves grid (19 BCBS 368 buckets x 7 standard scenarios) for a snapshot date as a Parquet file.
  Without `snapshot_date` the latest available curves are returned. Requires the curves API key, see
  [[curves.settings/curves-api-key]]."
  [_route-params
   {:keys [snapshot_date] format-param :format} :- [:map {:closed true}
                                                    [:snapshot_date {:optional true} [:maybe [:re #"^\d{4}-\d{2}-\d{2}$"]]]
                                                    [:format {:optional true} [:maybe [:enum "parquet"]]]]]
  (let [snapshot-date (parse-snapshot-date snapshot_date)
        _             (api/check-400 (or (nil? format-param) (= "parquet" format-param))
                                     (tru "Unsupported format: only parquet is available."))
        {:keys [snapshot-date rows]} (curves.core/export-rows snapshot-date)
        parquet-bytes (curves.parquet/rows->parquet-bytes rows)]
    {:status  200
     :headers {"Content-Type"        "application/octet-stream"
               "Content-Disposition" (format "attachment; filename=\"curves_%s.parquet\"" snapshot-date)}
     :body    (ByteArrayInputStream. parquet-bytes)}))
