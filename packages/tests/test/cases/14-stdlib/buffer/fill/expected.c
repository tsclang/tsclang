#include "runtime.h"

typedef struct { uint8_t *data; size_t length; } Buffer;

int main(void) {
    TSC_INIT();
    uint8_t _buf_data_0[4] = {0};
    const Buffer buf = {.data = _buf_data_0, .length = 4};
    memset(buf.data, 0xFF, buf.length);
    tsc_out_u32((unsigned)buf.data[0]);
    tsc_out_ch('\n');
    tsc_out_u32((unsigned)buf.data[3]);
    tsc_out_ch('\n');
    return 0;
}
