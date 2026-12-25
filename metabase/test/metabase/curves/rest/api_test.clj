(ns metabase.curves.rest.api-test
  (:require
   [clojure.test :refer :all]
   [metabase.curves.core :as curves.core]
   [metabase.curves.test-util :as curves.test-util]
   [metabase.test :as mt]
   [metabase.test.fixtures :as fixtures]
   [metabase.test.http-client :as client]
   [metabase.test.server.handler :as test.server.handler])
  (:import
   (java.io InputStream)
   (java.time LocalDate)))

(use-fixtures :once (fixtures/initialize :db :web-server))

(set! *warn-on-reflection* true)

(def ^:private api-key-headers
  {:request-options {:headers {"x-metabase-apikey" "curves-test-key"}}})

(defn- raw-get
  "Run a GET through the full server handler without [[client]]'s UTF-8 body coercion, which would corrupt
  binary payloads."
  [uri query-string]
  (let [result (promise)]
    ((test.server.handler/test-handler)
     {:request-method :get
      :uri            uri
      :query-string   query-string
      :remote-addr    "127.0.0.1"
      :headers        {"x-metabase-apikey" "curves-test-key"}}
     #(deliver result %)
     #(throw %))
    @result))

(defn- body->bytes
  ^bytes [body]
  (cond
    (bytes? body)
    body

    (instance? InputStream body)
    (with-open [in ^InputStream body]
      (.readAllBytes in))

    :else
    (throw (ex-info "Unexpected response body type" {:type (type body)}))))

(deftest requires-api-key-test
  (mt/with-temporary-setting-values [curves-api-key "curves-test-key"]
    (testing "403 without the key, even when logged in"
      (is (= 403 (:status (mt/user-http-request-full-response :crowberto :get 403 "v1/curves")))))
    (testing "403 with a wrong key"
      (is (= 403 (:status (client/client-full-response :get 403 "v1/curves"
                                                       {:request-options {:headers {"x-metabase-apikey" "wrong"}}}))))))
  (mt/with-temporary-setting-values [curves-api-key nil]
    (testing "403 while the key is unset"
      (is (= 403 (:status (client/client-full-response :get 403 "v1/curves" api-key-headers)))))))

(deftest ^:synchronized download-test
  (mt/with-temporary-setting-values [curves-api-key "curves-test-key"]
    (let [rows (mapv (fn [i]
                       {:bucket_id     (inc (mod i 19))
                        :tenor_years   (float 0.0028)
                        :scenario_code "base"
                        :df            (double (- 100 (* 0.01 i)))})
                     (range (* 19 7)))]
      (mt/with-dynamic-fn-redefs [curves.core/export-rows (fn [snapshot-date]
                                                            {:snapshot-date (or snapshot-date (LocalDate/parse "2026-11-28"))
                                                             :rows          rows})]
        (testing "200 with a Parquet payload"
          (let [response (raw-get "/api/v1/curves" nil)]
            (is (= 200 (:status response)))
            (is (= "application/octet-stream" (get-in response [:headers "Content-Type"])))
            (is (= rows (curves.test-util/parquet-bytes->rows (body->bytes (:body response)))))))
        (testing "snapshot_date and format query params are accepted"
          (let [response (raw-get "/api/v1/curves" "snapshot_date=2026-11-28&format=parquet")]
            (is (= 200 (:status response)))))
        (testing "400 on an unsupported format"
          (client/client :get 400 "v1/curves" api-key-headers :format "csv"))))))

(deftest market-curves-test
  (testing "requires a session and a valid date"
    (client/client :get 401 "market-curves" :date "2026-12-24")
    (mt/user-http-request :rasta :get 400 "market-curves")
    (mt/user-http-request :rasta :get 400 "market-curves" :date "2026-02-30"))
  (testing "serves the requested snapshot as JSON without an API key"
    (mt/with-dynamic-fn-redefs [curves.core/market-curves
                                (fn [date] {:market {:report_date (str date)} :rows []})]
      (is (= {:market {:report_date "2026-12-24"} :rows []}
             (mt/user-http-request :rasta :get 200 "market-curves" :date "2026-12-24"))))))
