# Le .jar est construit par Jenkins (etape Build & Tests) : l'image ne fait que l'empaqueter.
FROM eclipse-temurin:21-jre-alpine

# Utilisateur non-root dedie (UID/GID fixes)
RUN addgroup -S -g 10001 app && adduser -S -u 10001 -G app app

WORKDIR /app
COPY --chown=app:app target/taskmanager-1.0.0.jar app.jar

USER 10001:10001
EXPOSE 8080

# Options JVM adaptees aux conteneurs (limites memoire Kubernetes)
ENV JAVA_OPTS="-XX:MaxRAMPercentage=75.0 -XX:+ExitOnOutOfMemoryError"

ENTRYPOINT ["sh", "-c", "exec java $JAVA_OPTS -jar /app/app.jar"]