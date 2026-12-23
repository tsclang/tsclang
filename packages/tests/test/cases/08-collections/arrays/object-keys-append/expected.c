#include "runtime.h"

typedef struct { int32_t x; int32_t y; } Point;

#define tsc_array_push_string(arr, ...) do { Array_string *_a_ = (arr); String _v_ = (__VA_ARGS__); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (String*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(String)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

int main(void) {
    TSC_INIT();
    Point p = {0};
    p.x = 10;
    p.y = 20;
    Point _obj_0 = p;
    String _lit_2[] = {STR_LIT("x"), STR_LIT("y")};
    String *_d_3 = (String*)_tsc_arr_data_alloc(2 * sizeof(String));
    memcpy(_d_3, _lit_2, 2 * sizeof(String));
    Array_string _keys_1 = {.data = _d_3, .length = 2, .capacity = 2};
    Array_string keys = _keys_1;
    tsc_array_push_string(&keys, STR_LIT("z"));
    tsc_out_u64((uint64_t)keys.length);
    tsc_out_ch('\n');
    tsc_out_string(keys.data[2]);
    tsc_out_ch('\n');
    tsc_array_free_string(&keys);
    return 0;
}
