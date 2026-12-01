#include "runtime.h"

typedef struct { uint8_t *data; size_t length; } Buffer;

int main(void) {
    TSC_INIT();
    uint8_t _buf_data_0[1024] = {0};
    const Buffer buf = {.data = _buf_data_0, .length = 1024};
    tsc_out_u64((uint64_t)buf.length);
    tsc_out_ch('\n');
    return 0;
}
