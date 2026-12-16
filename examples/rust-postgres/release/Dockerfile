FROM scratch
COPY root/ /
ENV LD_LIBRARY_PATH=/lib SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt
USER 65532:65532
ENTRYPOINT ["/srijika-orders"]
CMD ["--port", "3000"]
