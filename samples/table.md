# Table preview

| Projet | Statut | Priorite | Responsable |
| --- | --- | --- | --- |
| Alpha | En cours | Haute | Alice |
| Beta | Termine | Moyenne | Bob |
| Gamma | En cours | Basse | Charlie |
| Delta | Bloque | Haute | Alice |
| Epsilon | Termine | Basse | Dana |
| Zeta | En cours | Moyenne | Bob |
| Eta | Bloque | Haute | Charlie |
| Theta | Termine | Moyenne | Alice |
| Iota | En cours | Basse | Dana |
| Kappa | Termine | Haute | Bob |
| Lambda | En cours | Moyenne | Charlie |
| Mu | Bloque | Basse | Alice |
| Nu | Termine | Haute | Dana |
| Xi | En cours | Moyenne | Bob |
| Omicron | Termine | Basse | Charlie |
| Pi | Bloque | Haute | Alice |
| Rho | En cours | Moyenne | Dana |
| Sigma | Termine | Basse | Bob |
| Tau | En cours | Haute | Charlie |
| Upsilon | Bloque | Moyenne | Dana |

## Parser cases

| Value | Note |
| :--- | ---: |
| alpha \| beta | Escaped pipe |
| `left|right` | Inline code pipe |
| C:\temp | Preserved backslash |

```md
| This | is not a table |
| --- | --- |
| because | it is fenced |
```
