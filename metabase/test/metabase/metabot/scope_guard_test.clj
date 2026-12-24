(ns metabase.metabot.scope-guard-test
  (:require
   [clojure.test :refer [deftest is testing]]
   [metabase.metabot.scope-guard :as scope-guard]))

(deftest answer-presentation-requires-verdict-test
  (let [answer [{:type :text :text "PV"} {:type :data :data {:chart 1}}]
        judge (ns-resolve 'metabase.metabot.scope-guard 'on-topic?)]
    (testing "Approved parts stay ordered, without intermediate reasoning"
      (with-redefs-fn {judge (fn [question text]
                              (is (= "Что такое PV?" question))
                              (= "PV" text))}
        #(is (= answer (into [] (scope-guard/guard-xf "Что такое PV?")
                             (conj answer {:type :reasoning :text "internal"}))))))
    (testing "Reject both the text and chart"
      (with-redefs-fn {judge (constantly false)}
        #(let [result (into [] (scope-guard/guard-xf "Вопрос") answer)]
           (is (= [:text] (mapv :type result)))
           (is (not= "PV" (:text (first result)))))))
    (testing "Do not release a chart when there is no answer to classify"
      (with-redefs-fn {judge (fn [& _] (throw (ex-info "Unexpected call" {})))}
        #(is (= [:text] (mapv :type (into [] (scope-guard/guard-xf "Вопрос") [(last answer)]))))))))

(deftest question-check-preserves-the-original-text-test
  (let [question "Как изменится кривая при шоке +75 б.п.?"
        judge (ns-resolve 'metabase.metabot.scope-guard 'approved?)]
    (with-redefs-fn {judge (fn [_ evidence]
                             (is (= {:question question} evidence))
                             true)}
      #(is (scope-guard/question-allowed? question)))
    (with-redefs-fn {judge (constantly false)}
      #(is (not (scope-guard/question-allowed? question))))
    (is (not (scope-guard/question-allowed? "")))))
