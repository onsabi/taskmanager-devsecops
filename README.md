# Task Manager DevSecOps

Application de gestion de tâches (Spring Boot 3.5.16, Java 21) avec une chaîne CI/CD DevSecOps complète : tests, analyse statique, analyse des dépendances, scan d'image, publication Docker Hub, déploiement Kubernetes (Minikube) et test dynamique OWASP ZAP.

Projet réalisé dans le cadre du mini-projet DevSecOps (ISET, 3e année RSI, 2026-2027).

## Architecture

```
GitHub ──push──> Jenkins (taskmanager-pipeline)
                   │
                   ├─ Checkout SCM
                   ├─ Build & Tests unitaires (Maven, JUnit 5, JaCoCo)
                   ├─ SonarQube (analyse SAST + Quality Gate)
                   ├─ OWASP Dependency-Check (CVE des dépendances)
                   ├─ Construction Docker (image eclipse-temurin:21-jre-alpine)
                   ├─ Trivy (scan de l'image, vulnérabilités CRITICAL bloquantes)
                   ├─ Publication Docker Hub (onsabi/taskmanager)
                   ├─ Déploiement Kubernetes (Minikube, 2 réplicas)
                   └─ OWASP ZAP baseline (DAST, non bloquant)
```

Les étapes SonarQube, Dependency-Check, Trivy et ZAP produisent des rapports archivés dans le build Jenkins.

## Prérequis

- Java 21 et Maven 3.9 (pour lancer les tests en local)
- Docker
- Jenkins (avec les plugins Pipeline, Git, JaCoCo, HTML Publisher, JUnit, SonarQube Scanner, OWASP Dependency-Check)
- SonarQube (version communautaire) accessible sur `localhost:9000`
- Minikube (driver docker) et kubectl
- Un compte Docker Hub avec un token d'accès (Read & Write)

## Installation et lancement en local

```bash
git clone https://github.com/onsabi/taskmanager-devsecops.git
cd taskmanager-devsecops
mvn clean verify          # compile, tests unitaires, couverture JaCoCo
java -jar target/taskmanager-1.0.0.jar
```

L'application écoute sur le port 8080. Le endpoint de santé est `/actuator/health`.

## Tests

- 13 tests unitaires et d'intégration (JUnit 5, Mockito, Spring Boot Test) : `TaskServiceTest` (7) et `TaskControllerTest` (6).
- Couverture JaCoCo (dernier build) : 96 % des instructions, 100 % des branches, 94 % des lignes.

## Conteneurisation

Le Dockerfile utilise une image de base `eclipse-temurin:21-jre-alpine` et :

- exécute l'application avec un utilisateur non root (UID/GID 10001) ;
- lance la JVM avec `-XX:MaxRAMPercentage=75.0 -XX:+ExitOnOutOfMemoryError` ;
- n'embarque que le jar produit par Maven (voir `.dockerignore`).

```bash
mvn clean package -DskipTests
docker build -t onsabi/taskmanager:local .
docker run --rm -p 8080:8080 onsabi/taskmanager:local
```

## Pipeline Jenkins

Le Jenkinsfile à la racine décrit toutes les étapes. Les credentials attendus dans Jenkins (Manage Jenkins > Credentials) sont :

| ID | Type | Usage |
|---|---|---|
| `dockerhub-creds` | Username with password | Publication sur Docker Hub |
| `sonar-token` | Secret text | Authentification SonarQube |
| `nvd-api-key` | Secret text | Clé NVD pour Dependency-Check (recommandée) |
| `kubeconfig` | Secret file | Accès au cluster Minikube |

Le serveur SonarQube doit être configuré dans Jenkins sous le nom `SonarQube`.

Les branches `main` et `develop` sont construites. La publication Docker Hub est faite pour les deux ; le déploiement Kubernetes et le scan ZAP ne sont lancés que sur `main`.

## Sécurité

### Analyse statique (SonarQube)

Le Quality Gate est vérifié directement par Maven (`-Dsonar.qualitygate.wait=true`). Aucun webhook n'est utilisé : Jenkins attend le résultat de l'analyse.

### Dépendances (OWASP Dependency-Check)

- Échec du build à partir d'un CVSS de 7.
- Les analyseurs RetireJS, NodeAudit et OSS Index sont désactivés (projet Maven/Java uniquement).
- Les faux positifs et les vulnérabilités sans correctif disponible sont listés dans `dependency-check-suppressions.xml`, chacun avec une date d'expiration (30/06/2027) et une justification.

### Image Docker (Trivy)

- Trivy 0.56.0 est exécuté hors ligne : les bases de données sont stockées dans le volume Docker `trivy-cache` et la mise à jour est désactivée (`--skip-db-update`).
- Les bases ont été téléchargées depuis le miroir public AWS ECR (`public.ecr.aws/aquasecurity/trivy-db` et `trivy-java-db`), car `ghcr.io` était inaccessible depuis la VM.
- La première passe (HIGH, CRITICAL) est informative. La seconde passe (CRITICAL, `--exit-code 1`) est bloquante.
- Les CVE sans correctif compatible avec la ligne Spring Boot 3.5 sont listées dans `.trivyignore`, avec la justification et une date de réévaluation (30/06/2027).

### Test dynamique (OWASP ZAP)

Le scan `zap-baseline.py` cible `http://<IP Minikube>:30080/actuator/health` (service NodePort). Le résultat est non bloquant. Le dernier scan a donné 0 FAIL, 3 WARN et 65 PASS. Les avertissements concernent les en-têtes `X-Content-Type-Options` et `Cross-Origin-Resource-Policy`, et le cache des réponses.

## Déploiement Kubernetes

Les manifests sont dans le dossier `k8s/` :

- `deployment.yaml` : 2 réplicas, image `DOCKER_IMAGE_PLACEHOLDER` (remplacée par Jenkins avec `sed`), limites de ressources, `startupProbe`, `readinessProbe` et `livenessProbe` sur `/actuator/health`, conteneur non root, système de fichiers en lecture seule (le dossier `/tmp` est un `emptyDir`).
- `service.yaml` : service NodePort 30080.

Déploiement manuel :

```bash
minikube start --driver=docker
kubectl apply -f k8s/deployment.yaml   # après remplacement de l'image
kubectl apply -f k8s/service.yaml
kubectl rollout status deployment/taskmanager
minikube service taskmanager --url
```

## Structure du dépôt

```
├── src/                          Code source et tests
├── k8s/                          Manifests Kubernetes
├── Dockerfile                    Image de l'application
├── .dockerignore
├── Jenkinsfile                   Pipeline CI/CD
├── pom.xml                       Dépendances Maven et plugins (JaCoCo, Dependency-Check)
├── dependency-check-suppressions.xml
├── .trivyignore
└── README.md
```

## Difficultés rencontrées

- **Accès réseau à Trivy et Docker Hub** : `ghcr.io` inaccessible, puis erreur DNS sur la VM. Solution : base Trivy téléchargée et importée dans un volume, et redémarrage du résolveur DNS.
- **Conditions de branche** : la directive `branch` ne fonctionne pas dans un job pipeline classique. Remplacée par `expression { env.GIT_BRANCH?.endsWith('main') }`.
- **Probes Kubernetes** : la liveness probe tuait le conteneur pendant le démarrage de Spring Boot. Corrigé par une `startupProbe` et des délais adaptés.
- **Cible ZAP** : `minikube service` n'est pas disponible pour l'utilisateur `jenkins`. Remplacé par `kubectl` (IP du nœud et nodePort).
- **Credentials sensibles** : le kubeconfig n'est jamais versionné ; il est stocké dans Jenkins comme credential de type Secret file et les copies locales sont supprimées.

## Limites connues

- Minikube est un cluster local : l'URL de l'application n'est accessible que depuis la machine hôte.
- ZAP en mode baseline (scan passif et spider court), sans authentification.
- Les avertissements d'en-têtes HTTP ZAP ne sont pas corrigés dans l'application.![alt text](image-1.png)