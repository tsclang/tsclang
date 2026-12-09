#include "runtime.h"

typedef struct { String tag; } Item;
typedef struct { Item *data; size_t length; size_t capacity; } Array_Item;
typedef struct { Array_Item items; } Box;

#define tsc_array_free_Item(arr) do { Array_Item *_a_ = (arr); if (_a_->data) { for (size_t _i_ = 0; _i_ < _a_->length; _i_++) Item_free(&_a_->data[_i_]); if (_a_->capacity > 0) _tsc_arr_data_free(_a_->data); } _a_->data = NULL; _a_->length = 0; _a_->capacity = 0; } while(0)
#define tsc_array_push_Item(arr, ...) do { Array_Item *_a_ = (arr); Item _v_ = (__VA_ARGS__); tsc_string_retain(_v_.tag); if (_a_->length >= _a_->capacity) { size_t _nc_ = _a_->capacity == 0 ? 8 : _a_->capacity * 2; _a_->data = (Item*)_tsc_arr_data_realloc(_a_->data, _nc_ * sizeof(Item)); _a_->capacity = _nc_; } _a_->data[_a_->length++] = _v_; } while(0)

static Item Item_new(String t) {
    Item self = {0};
    { String _tsc_tmp = t; tsc_string_retain(_tsc_tmp); tsc_string_release(self.tag); self.tag = _tsc_tmp; }
    return self;
}

static void Item_free(Item *self) {
    if (!self) return;
    tsc_string_release(self->tag);
}

static Box Box_new(Array_Item a) {
    Box self = {0};
    tsc_array_free_Item(&self.items);
    Item *_d_0 = (Item *)_tsc_arr_data_alloc(a.length * sizeof(Item));
    memcpy(_d_0, a.data, a.length * sizeof(Item));
    for (size_t _ri_ = 0; _ri_ < a.length; _ri_++) tsc_string_retain(_d_0[_ri_].tag);
    self.items = (Array_Item){.data = _d_0, .length = a.length, .capacity = a.length};
    tsc_array_free_Item(&a);
    return self;
}

static void Box_free(Box *self) {
    if (!self) return;
    tsc_array_free_Item(&self->items);
}

void _tsc_main(void) {
    Item _lit_2[] = {Item_new(STR_LIT("a")), Item_new(STR_LIT("b"))};
    Item *_d_3 = (Item*)_tsc_arr_data_alloc(2 * sizeof(Item));
    memcpy(_d_3, _lit_2, 2 * sizeof(Item));
    Array_Item _arrlit_4 = {.data = _d_3, .length = 2, .capacity = 2};
    Box b = Box_new(_arrlit_4);
    tsc_out_string(b.items.data[0].tag);
    tsc_out_ch('\n');
    tsc_out_string(b.items.data[1].tag);
    tsc_out_ch('\n');
    Box_free(&b);
}

int main(void) {
    TSC_INIT();
    _tsc_main();
    return 0;
}
