#include "runtime.h"

int main(void) {
    TSC_INIT();
    Array_string arr = {.data = NULL, .length = 0, .capacity = 0};
    tsc_array_unshift_string(&arr, STR_LIT("world"));
    tsc_array_unshift_string(&arr, STR_LIT("hello"));
    tsc_out_u64((uint64_t)arr.length);
    tsc_out_ch('\n');
    tsc_out_string(tsc_array_get_checked_string(arr, 0));
    tsc_out_ch('\n');
    return 0;
}
