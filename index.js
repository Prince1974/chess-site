// Point d'entrée Render : démarre explicitement le serveur Express/Socket.io.
const { server } = require('./server.js');

const PORT = process.env.PORT || 8080;

if (!server.listening) {
  server.listen(PORT, () => {
    console.log('Masterchessis Serveur en écoute sur le port ' + PORT);
  });
}
