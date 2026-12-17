FROM scratch
COPY orders /srijika-orders
COPY ca-certificates.crt /etc/ssl/certs/ca-certificates.crt
ENV SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
USER 65532:65532
ENTRYPOINT ["/srijika-orders"]
CMD ["--port", "3000"]
