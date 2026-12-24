(ns metabase.api-routes.portfolio-proxy-test
  (:require
   [clj-http.client :as http]
   [clojure.test :refer [deftest is]]
   [metabase.api-routes.portfolio-proxy :as proxy])
  (:import
   (java.io ByteArrayInputStream)
   (java.net SocketTimeoutException)))

(def ^:private read-request
  {:request-method :get
   :path-info      "/v1/runs/abc/summary"
   :query-string   "deal=42&scenario=base"
   :headers        {"cookie" "session" "authorization" "private"}})

(deftest restricted-routes-test
  (with-redefs [http/request (fn [_] (is false "Unexpected upstream request"))]
    (is (= 404 (:status (proxy/handle false read-request))))
    (doseq [path ["/dashboard/curves" "/dashboard/../admin" "//another-host" "/v1/runs/abc/delete"]]
      (is (= 404 (:status (proxy/handle true (assoc read-request :path-info path))))))
    (is (= 403 (:status (proxy/handle true {:request-method :post :path-info "/dashboard/generate"}))))))

(deftest response-test
  (with-redefs [http/request (fn [opts]
                               (is (= "https://95.31.6.128:61945/v1/runs/abc/summary?deal=42&scenario=base" (:url opts)))
                               (is (= :none (:redirect-strategy opts)))
                               (is (nil? (:headers opts)))
                               {:status 202 :headers {"Content-Type" "application/json" "Set-Cookie" "secret"}})]
    (let [response (proxy/handle true read-request)]
      (is (= 202 (:status response)))
      (is (= "application/json" (get-in response [:headers "Content-Type"])))
      (is (nil? (get-in response [:headers "Set-Cookie"])))))
  (with-redefs [http/request (fn [_] (throw (SocketTimeoutException.)))]
    (is (= 504 (:status (proxy/handle true read-request)))))
  (with-redefs [http/request (constantly {:status 302 :headers {"Location" "https://example.org"}})]
    (is (= 502 (:status (proxy/handle true read-request))))))

(deftest upload-test
  (let [body (ByteArrayInputStream. (byte-array 42))
        mime "multipart/form-data; boundary=example"
        req  {:request-method :post :path-info "/api/v1/calculations/import-csv"
              :headers {"origin" "https://curves-dev.faberge-eggs.ru" "content-type" mime "content-length" "42"}
              :body body}]
    (with-redefs [http/request (fn [opts]
                                 (is (identical? body (:body opts)))
                                 (is (= mime (get-in opts [:headers "Content-Type"])))
                                 (is (= 42 (:length opts)))
                                 {:status 202})]
      (is (= 202 (:status (proxy/handle true req))))
      (is (= 413 (:status (proxy/handle true (assoc-in req [:headers "content-length"] "50000000"))))))))
