import { matchUpperDentalImages, type MatchRequest } from "./photoCorrespondence";

self.onmessage = (event: MessageEvent<MatchRequest>) => {
  self.postMessage(matchUpperDentalImages(event.data));
};
