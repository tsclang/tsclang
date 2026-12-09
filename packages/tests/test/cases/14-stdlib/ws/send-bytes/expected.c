#include "runtime.h"
#include "std/ws.h"

int main(void) {
    TSC_INIT();
    TscWebSocket ws = tsc_ws_connect(STR_LIT("ws://localhost:8080"));
    uint8_t _lit_0[] = {0x01, 0x02, 0x03};
    uint8_t *_d_1 = (uint8_t*)_tsc_arr_data_alloc(3 * sizeof(uint8_t));
    memcpy(_d_1, _lit_0, 3 * sizeof(uint8_t));
    Array_u8 data = {.data = _d_1, .length = 3, .capacity = 3};
    tsc_ws_send_bytes(&ws, data.data, data.length);
    tsc_array_free_u8(&data);
    return 0;
}
