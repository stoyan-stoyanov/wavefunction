#include <stdint.h>

uint64_t WFCreate(void);
int WFConnect(uint64_t handle, const char *route, const char *pin, const char *secret);
char *WFExchange(uint64_t handle, const char *request, int seconds);
void WFFree(char *message);
void WFClose(uint64_t handle);
