(ns metabase.curves.rest.api-test
  (:require
   [clojure.test :refer :all]
   [metabase.curves.core :as curves.core]
   [metabase.curves.parquet :as curves.parquet]
   [metabase.test :as mt]
   [metabase.test.fixtures :as fixtures]
   [metabase.test.http-client :as client])
  (:import
   (java.io InputStream)
   (java.time LocalDate)))

(use-fixtures :once (fixtures/initialize :db :web-server))

(set! *warn-on-reflection* true)

(def ^:private api-key-headers
  {:request-options {:headers {"x-metabase-apikey" "curves-test-key"}}})

(defn- response-bytes
  ^bytes [body]
  (cond
    (bytes? body)
    body

    (instance? InputStream body)
    (with-open [in ^InputStream body]
      (.readAllBytes in))

    :else
    (.getBytes (str body) "UTF-8")))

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
          (let [response (client/client-full-response :get 200 "v1/curves" api-key-headers)]
            (is (= 200 (:status response)))
            (is (= "application/octet-stream" (get-in response [:headers "Content-Type"])))
            (is (= rows (curves.parquet/parquet-bytes->rows (response-bytes (:body response)))))))
        (testing "snapshot_date and format query params are accepted"
          (let [response (client/client-full-response :get 200 "v1/curves" api-key-headers
                                                      :snapshot_date "2026-11-28"
                                                      :format        "parquet")]
            (is (= 200 (:status response)))))
        (testing "400 on an unsupported format"
          (client/client :get 400 "v1/curves" api-key-headers :format "csv"))))))
