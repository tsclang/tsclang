#include "runtime.h"

int main(void) {
    TSC_INIT();
    TscMap_string_i32 m = tsc_map_create_string_i32();
    tsc_out_u64((uint64_t)m.size);
    tsc_out_ch('\n');
    return 0;
}
