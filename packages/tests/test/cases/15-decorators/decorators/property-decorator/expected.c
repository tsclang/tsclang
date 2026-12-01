#include "runtime.h"

typedef struct { const int32_t id; } Entity;

int main(void) {
    TSC_INIT();
    Entity e = { .id = 1 };
    tsc_out_i32(e.id);
    tsc_out_ch('\n');
    return 0;
}
